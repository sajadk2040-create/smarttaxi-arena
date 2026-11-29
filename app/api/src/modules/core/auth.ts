import { createHash, randomBytes } from 'node:crypto';
import type { Pool } from 'pg';
import { hashPassword } from './password.js';
import type { Grant, ScopeType } from './authz.js';

export const SESSION_DAYS = 30;
export const WINDOW_MINUTES = 15;
export const MAX_FAILS_PER_MOBILE = 5;
export const MAX_FAILS_PER_IP = 20;

export type SessionUser = { id: string; fullName: string; mobile: string; status: string };
export type UserWithHash = SessionUser & { passwordHash: string | null };

export class MobileTakenError extends Error {
  constructor() {
    super('mobile already registered');
  }
}

const hashToken = (token: string) => createHash('sha256').update(token).digest('hex');

type UserRow = { id: string; full_name: string; mobile: string; status: string };
const toUser = (r: UserRow): SessionUser => ({
  id: r.id,
  fullName: r.full_name,
  mobile: r.mobile,
  status: r.status,
});

export async function createUser(
  pool: Pool,
  input: { fullName: string; mobile: string; password: string; roleCode: string; createdBy?: string },
): Promise<SessionUser> {
  const hash = await hashPassword(input.password);
  const client = await pool.connect();
  try {
    await client.query('BEGIN');
    const u = await client.query(
      `INSERT INTO users (full_name, mobile, password_hash) VALUES ($1, $2, $3)
       RETURNING id, full_name, mobile, status`,
      [input.fullName, input.mobile, hash],
    );
    const r = await client.query(
      `INSERT INTO user_roles (user_id, role_id, assigned_by)
       SELECT $1, id, $2 FROM roles WHERE code = $3 AND status = 'ACTIVE'`,
      [u.rows[0].id, input.createdBy ?? null, input.roleCode],
    );
    if (r.rowCount === 0) throw new Error(`role ${input.roleCode} not found`);
    await client.query('COMMIT');
    return toUser(u.rows[0]);
  } catch (err) {
    await client.query('ROLLBACK').catch(() => undefined);
    if ((err as { code?: string }).code === '23505') throw new MobileTakenError();
    throw err;
  } finally {
    client.release();
  }
}

/** Creates or updates a SUPER_ADMIN user (used by the create-admin CLI). */
export async function upsertAdmin(
  pool: Pool,
  input: { fullName: string; mobile: string; password: string },
): Promise<SessionUser> {
  const hash = await hashPassword(input.password);
  const client = await pool.connect();
  try {
    await client.query('BEGIN');
    const u = await client.query(
      `INSERT INTO users (full_name, mobile, password_hash) VALUES ($1, $2, $3)
       ON CONFLICT (mobile) DO UPDATE
         SET full_name = EXCLUDED.full_name, password_hash = EXCLUDED.password_hash, status = 'ACTIVE'
       RETURNING id, full_name, mobile, status`,
      [input.fullName, input.mobile, hash],
    );
    await client.query(
      `INSERT INTO user_roles (user_id, role_id)
       SELECT $1, id FROM roles WHERE code = 'SUPER_ADMIN'
       ON CONFLICT DO NOTHING`,
      [u.rows[0].id],
    );
    await client.query(
      `INSERT INTO audit_logs (user_id, action, module, record_id, description)
       VALUES ($1, 'user.upsert_admin', 'core', $2, 'SUPER_ADMIN created or updated by CLI')`,
      [u.rows[0].id, String(u.rows[0].id)],
    );
    await client.query('COMMIT');
    return toUser(u.rows[0]);
  } catch (err) {
    await client.query('ROLLBACK').catch(() => undefined);
    throw err;
  } finally {
    client.release();
  }
}

export async function findUserByMobile(pool: Pool, mobile: string): Promise<UserWithHash | null> {
  const r = await pool.query(
    `SELECT id, full_name, mobile, status, password_hash FROM users WHERE mobile = $1`,
    [mobile],
  );
  if (r.rowCount === 0) return null;
  return { ...toUser(r.rows[0]), passwordHash: r.rows[0].password_hash };
}

export async function recentFailures(
  pool: Pool,
  mobile: string,
  ip: string,
): Promise<{ byMobile: number; byIp: number }> {
  const r = await pool.query(
    `SELECT count(*) FILTER (WHERE mobile = $1)::int AS by_mobile,
            count(*) FILTER (WHERE ip_address = $2)::int AS by_ip
       FROM login_attempts
      WHERE success = false AND attempted_at > now() - ($3 || ' minutes')::interval`,
    [mobile, ip, String(WINDOW_MINUTES)],
  );
  return { byMobile: r.rows[0].by_mobile, byIp: r.rows[0].by_ip };
}

export async function recordAttempt(
  pool: Pool,
  mobile: string,
  ip: string,
  success: boolean,
  reason?: string,
): Promise<void> {
  await pool.query(
    `INSERT INTO login_attempts (mobile, ip_address, success, failure_reason) VALUES ($1, $2, $3, $4)`,
    [mobile, ip, success, reason ?? null],
  );
}

export async function createSession(
  pool: Pool,
  userId: string,
  ip: string,
  userAgent: string | undefined,
): Promise<{ token: string; expiresAt: Date }> {
  const token = randomBytes(32).toString('base64url');
  const expiresAt = new Date(Date.now() + SESSION_DAYS * 86_400_000);
  await pool.query(
    `INSERT INTO auth_sessions (user_id, token_hash, expires_at, ip_address, user_agent)
     VALUES ($1, $2, $3, $4, $5)`,
    [userId, hashToken(token), expiresAt, ip, userAgent ?? null],
  );
  await pool.query(`UPDATE users SET last_login_at = now() WHERE id = $1`, [userId]);
  return { token, expiresAt };
}

export async function loadGrants(pool: Pool, userId: string): Promise<Grant[]> {
  const r = await pool.query(
    `SELECT r.code AS role_code, ur.scope_type, ur.scope_id,
            COALESCE(array_agg(p.code) FILTER (WHERE p.code IS NOT NULL), '{}') AS permissions
       FROM user_roles ur
       JOIN roles r ON r.id = ur.role_id AND r.status = 'ACTIVE'
       LEFT JOIN role_permissions rp ON rp.role_id = r.id
       LEFT JOIN permissions p ON p.id = rp.permission_id
      WHERE ur.user_id = $1 AND ur.status = 'ACTIVE'
      GROUP BY ur.id, r.code, ur.scope_type, ur.scope_id`,
    [userId],
  );
  return r.rows.map((row) => ({
    roleCode: row.role_code as string,
    scopeType: row.scope_type as ScopeType,
    scopeId: (row.scope_id as string | null) ?? null,
    permissions: row.permissions as string[],
  }));
}

export async function loadSession(
  pool: Pool,
  token: string,
): Promise<{ user: SessionUser; grants: Grant[] } | null> {
  const r = await pool.query(
    `SELECT s.id AS session_id, u.id, u.full_name, u.mobile, u.status
       FROM auth_sessions s JOIN users u ON u.id = s.user_id
      WHERE s.token_hash = $1 AND s.status = 'ACTIVE' AND s.expires_at > now() AND u.status = 'ACTIVE'`,
    [hashToken(token)],
  );
  if (r.rowCount === 0) return null;
  await pool.query(
    `UPDATE auth_sessions SET last_activity_at = now()
      WHERE id = $1 AND last_activity_at < now() - interval '1 minute'`,
    [r.rows[0].session_id],
  );
  return { user: toUser(r.rows[0]), grants: await loadGrants(pool, r.rows[0].id) };
}

export async function revokeSession(pool: Pool, token: string): Promise<void> {
  await pool.query(
    `UPDATE auth_sessions SET status = 'REVOKED', revoked_at = now()
      WHERE token_hash = $1 AND status = 'ACTIVE'`,
    [hashToken(token)],
  );
}

export async function audit(
  pool: Pool,
  e: { userId?: string; action: string; module: string; recordId?: string; description?: string; metadata?: object },
): Promise<void> {
  await pool.query(
    `INSERT INTO audit_logs (user_id, action, module, record_id, description, metadata)
     VALUES ($1, $2, $3, $4, $5, $6)`,
    [e.userId ?? null, e.action, e.module, e.recordId ?? null, e.description ?? null, JSON.stringify(e.metadata ?? {})],
  );
}
