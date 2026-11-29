import type { FastifyPluginAsync, FastifyReply } from 'fastify';
import type { Pool } from 'pg';
import { z } from 'zod';
import { allPermissions, globalPermissions } from './authz.js';
import {
  MAX_FAILS_PER_IP,
  MAX_FAILS_PER_MOBILE,
  MobileTakenError,
  SESSION_DAYS,
  audit,
  createSession,
  createUser,
  findUserByMobile,
  recentFailures,
  recordAttempt,
  revokeSession,
  type SessionUser,
} from './auth.js';
import { COOKIE } from './authPlugin.js';
import { normalizeMobile } from './mobile.js';
import { hashPassword, verifyPassword } from './password.js';

const registerSchema = z.object({
  fullName: z.string().trim().min(2).max(100),
  mobile: z.string().min(5).max(30),
  password: z.string().min(8).max(128),
});
const loginSchema = z.object({
  mobile: z.string().min(5).max(30),
  password: z.string().min(1).max(128),
});
const listSchema = z.object({
  limit: z.coerce.number().int().min(1).max(100).default(50),
  offset: z.coerce.number().int().min(0).default(0),
});

const invalid = { error: 'invalid_input', message: 'اطلاعات واردشده معتبر نیست' };

let dummyHash: Promise<string> | undefined;
const getDummyHash = () => (dummyHash ??= hashPassword('dummy-password-for-timing'));

export const coreRoutes: FastifyPluginAsync<{ pool: Pool }> = async (app, { pool }) => {
  const secure = process.env.COOKIE_SECURE === 'true';
  const setSessionCookie = (reply: FastifyReply, token: string) =>
    reply.setCookie(COOKIE, token, {
      path: '/',
      httpOnly: true,
      sameSite: 'lax',
      secure,
      maxAge: SESSION_DAYS * 86_400,
    });

  app.post('/auth/register', async (req, reply) => {
    const parsed = registerSchema.safeParse(req.body);
    const mobile = parsed.success ? normalizeMobile(parsed.data.mobile) : null;
    if (!parsed.success || !mobile) return reply.code(400).send(invalid);

    let user: SessionUser;
    try {
      user = await createUser(pool, {
        fullName: parsed.data.fullName,
        mobile,
        password: parsed.data.password,
        roleCode: 'PASSENGER',
      });
    } catch (err) {
      if (err instanceof MobileTakenError) {
        return reply.code(409).send({ error: 'mobile_taken', message: 'این شماره قبلاً ثبت شده است' });
      }
      throw err;
    }
    const { token } = await createSession(pool, user.id, req.ip, req.headers['user-agent']);
    await audit(pool, { userId: user.id, action: 'auth.register', module: 'core', recordId: user.id });
    setSessionCookie(reply, token);
    return reply.code(201).send({ user, token });
  });

  app.post('/auth/login', async (req, reply) => {
    const parsed = loginSchema.safeParse(req.body);
    const mobile = parsed.success ? normalizeMobile(parsed.data.mobile) : null;
    if (!parsed.success || !mobile) return reply.code(400).send(invalid);

    const fails = await recentFailures(pool, mobile, req.ip);
    if (fails.byMobile >= MAX_FAILS_PER_MOBILE || fails.byIp >= MAX_FAILS_PER_IP) {
      return reply.code(429).send({
        error: 'too_many_attempts',
        message: 'تلاش‌های ناموفق زیاد بود؛ ۱۵ دقیقه بعد دوباره امتحان کنید',
      });
    }

    const user = await findUserByMobile(pool, mobile);
    const ok = await verifyPassword(parsed.data.password, user?.passwordHash ?? (await getDummyHash()));
    if (!user || !user.passwordHash || !ok) {
      await recordAttempt(pool, mobile, req.ip, false, 'bad_credentials');
      return reply.code(401).send({ error: 'invalid_credentials', message: 'شماره یا رمز عبور درست نیست' });
    }
    if (user.status !== 'ACTIVE') {
      await recordAttempt(pool, mobile, req.ip, false, 'inactive');
      return reply.code(403).send({ error: 'inactive', message: 'حساب شما غیرفعال است' });
    }

    await recordAttempt(pool, mobile, req.ip, true);
    const { token } = await createSession(pool, user.id, req.ip, req.headers['user-agent']);
    await audit(pool, { userId: user.id, action: 'auth.login', module: 'core', recordId: user.id });
    setSessionCookie(reply, token);
    const { passwordHash: _omit, ...publicUser } = user;
    return reply.send({ user: publicUser, token });
  });

  app.post('/auth/logout', { preHandler: app.authenticate }, async (req, reply) => {
    await revokeSession(pool, req.auth!.token);
    await audit(pool, { userId: req.auth!.user.id, action: 'auth.logout', module: 'core' });
    reply.clearCookie(COOKIE, { path: '/' });
    return reply.code(204).send();
  });

  app.get('/auth/me', { preHandler: app.authenticate }, async (req) => {
    const { user, grants } = req.auth!;
    return {
      user,
      roles: grants.map((g) => ({ code: g.roleCode, scopeType: g.scopeType, scopeId: g.scopeId })),
      permissions: allPermissions(grants),
      globalPermissions: globalPermissions(grants),
    };
  });

  // Listing all users is a GLOBAL capability: a region-scoped users.view does not unlock it.
  app.get('/admin/users', { preHandler: app.requirePerm('users.view', { global: true }) }, async (req, reply) => {
    const q = listSchema.safeParse(req.query);
    if (!q.success) return reply.code(400).send(invalid);
    const total = Number((await pool.query('SELECT count(*) AS n FROM users')).rows[0].n);
    const r = await pool.query(
      `SELECT u.id, u.full_name, u.mobile, u.status, u.created_at, u.last_login_at,
              COALESCE(array_agg(DISTINCT r.code) FILTER (WHERE r.code IS NOT NULL), '{}') AS roles
         FROM users u
         LEFT JOIN user_roles ur ON ur.user_id = u.id AND ur.status = 'ACTIVE'
         LEFT JOIN roles r ON r.id = ur.role_id
        GROUP BY u.id
        ORDER BY u.created_at DESC
        LIMIT $1 OFFSET $2`,
      [q.data.limit, q.data.offset],
    );
    return {
      total,
      items: r.rows.map((row) => ({
        id: row.id,
        fullName: row.full_name,
        mobile: row.mobile,
        status: row.status,
        createdAt: row.created_at,
        lastLoginAt: row.last_login_at,
        roles: row.roles as string[],
      })),
    };
  });
};
