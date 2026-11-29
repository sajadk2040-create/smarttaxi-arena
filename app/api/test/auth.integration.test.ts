import { describe, it, expect, beforeAll, afterAll } from 'vitest';
import { buildApp } from '../src/app.js';
import { upsertAdmin } from '../src/modules/core/auth.js';
import { createTempDb } from './helpers/tempdb.js';

const url = process.env.DATABASE_URL;

describe.skipIf(!url)('auth (integration)', () => {
  let tmp: Awaited<ReturnType<typeof createTempDb>>;
  let app: ReturnType<typeof buildApp>;

  beforeAll(async () => {
    tmp = await createTempDb();
    app = buildApp({ checkDb: async () => true, pool: tmp.pool });
    await app.ready();
  }, 30000);

  afterAll(async () => {
    await app.close();
    await tmp.drop();
  });

  const post = (path: string, payload: object, token?: string) =>
    app.inject({
      method: 'POST',
      url: path,
      payload,
      headers: token ? { authorization: `Bearer ${token}` } : {},
    });
  const get = (path: string, token?: string) =>
    app.inject({ method: 'GET', url: path, headers: token ? { authorization: `Bearer ${token}` } : {} });

  let passengerToken = '';

  it('registers a passenger and sets an HttpOnly session cookie', async () => {
    const res = await post('/auth/register', { fullName: 'مسافر یک', mobile: '09120001111', password: 'passenger-pass-1' });
    expect(res.statusCode).toBe(201);
    expect(res.json().user.mobile).toBe('09120001111');
    passengerToken = res.json().token;
    expect(passengerToken.length).toBeGreaterThan(20);
    const cookie = String(res.headers['set-cookie']);
    expect(cookie).toContain('st_session=');
    expect(cookie).toContain('HttpOnly');
  });

  it('rejects a duplicate mobile written in another format, and weak input', async () => {
    const dup = await post('/auth/register', { fullName: 'تکراری', mobile: '+989120001111', password: 'passenger-pass-2' });
    expect(dup.statusCode).toBe(409);
    const weak = await post('/auth/register', { fullName: 'ضعیف', mobile: '09120002222', password: 'short' });
    expect(weak.statusCode).toBe(400);
    const badMobile = await post('/auth/register', { fullName: 'بد', mobile: '123', password: 'long-enough-pass' });
    expect(badMobile.statusCode).toBe(400);
  });

  it('login fails with a wrong password and works with the right one', async () => {
    const bad = await post('/auth/login', { mobile: '09120001111', password: 'wrong-password' });
    expect(bad.statusCode).toBe(401);
    const ok = await post('/auth/login', { mobile: '۰۹۱۲۰۰۰۱۱۱۱', password: 'passenger-pass-1' });
    expect(ok.statusCode).toBe(200);
    expect(ok.json().user.passwordHash).toBeUndefined();
  });

  it('/auth/me returns the PASSENGER role and its permissions only', async () => {
    const res = await get('/auth/me', passengerToken);
    expect(res.statusCode).toBe(200);
    const body = res.json();
    expect(body.roles.map((r: { code: string }) => r.code)).toEqual(['PASSENGER']);
    expect(body.permissions).toContain('self.profile');
    expect(body.permissions).not.toContain('users.view');
  });

  it('guards: 401 without a session, 403 without the permission', async () => {
    expect((await get('/admin/users')).statusCode).toBe(401);
    expect((await get('/admin/users', passengerToken)).statusCode).toBe(403);
  });

  it('a SUPER_ADMIN can list users', async () => {
    await upsertAdmin(tmp.pool, { fullName: 'مدیر', mobile: '09120009999', password: 'admin-long-password' });
    const login = await post('/auth/login', { mobile: '09120009999', password: 'admin-long-password' });
    expect(login.statusCode).toBe(200);
    const res = await get('/admin/users', login.json().token);
    expect(res.statusCode).toBe(200);
    expect(res.json().total).toBe(2);
    expect(res.json().items[0]).toHaveProperty('roles');
  });

  it('logout revokes the session', async () => {
    const out = await post('/auth/logout', {}, passengerToken);
    expect(out.statusCode).toBe(204);
    expect((await get('/auth/me', passengerToken)).statusCode).toBe(401);
  });

  it('locks a mobile after repeated failures, even with the right password', async () => {
    await post('/auth/register', { fullName: 'قفل', mobile: '09120003333', password: 'locked-user-pass' });
    for (let i = 0; i < 5; i++) {
      const r = await post('/auth/login', { mobile: '09120003333', password: 'nope-nope-nope' });
      expect(r.statusCode).toBe(401);
    }
    const blocked = await post('/auth/login', { mobile: '09120003333', password: 'locked-user-pass' });
    expect(blocked.statusCode).toBe(429);
  });

  it('writes audit log entries', async () => {
    const r = await tmp.pool.query(
      `SELECT count(*)::int AS n FROM audit_logs WHERE action IN ('auth.register', 'auth.login', 'auth.logout')`,
    );
    expect(r.rows[0].n).toBeGreaterThanOrEqual(3);
  });
});
