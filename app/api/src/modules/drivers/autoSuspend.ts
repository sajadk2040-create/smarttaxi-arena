import type { Pool, PoolClient } from 'pg';
import { audit } from '../core/auth.js';

export const DOC_LABEL: Record<string, string> = { LICENSE: 'گواهینامه', VEHICLE_CARD: 'کارت خودرو', INSURANCE: 'بیمه' };

async function withTx<T>(pool: Pool, fn: (c: PoolClient) => Promise<T>): Promise<T> {
  const c = await pool.connect();
  try {
    await c.query('BEGIN');
    const out = await fn(c);
    await c.query('COMMIT');
    return out;
  } catch (err) {
    await c.query('ROLLBACK').catch(() => undefined);
    throw err;
  } finally {
    c.release();
  }
}

/**
 * Suspends an APPROVED driver (same effect as the manual suspend, plus offline) and tells the driver why.
 * Returns false when nothing was done: the driver is not APPROVED, or `deferIfBusy` and a trip is in progress.
 */
export async function suspendDriver(pool: Pool, driverId: string, reason: string, opts: { actorUserId?: string; deferIfBusy?: boolean } = {}): Promise<boolean> {
  const userId = await withTx(pool, async (c) => {
    const r = await c.query('SELECT id, user_id, status FROM drivers WHERE id = $1 FOR UPDATE', [driverId]);
    const d = r.rows[0] as { id: string; user_id: string; status: string } | undefined;
    if (!d || d.status !== 'APPROVED') return null;
    if (opts.deferIfBusy) {
      const busy = await c.query(`SELECT 1 FROM trips WHERE driver_id = $1 AND status IN ('ASSIGNED', 'ACCEPTED', 'ARRIVED', 'ON_TRIP') LIMIT 1`, [d.id]);
      if (busy.rowCount) return null;
    }
    await c.query(
      `UPDATE drivers SET status = 'SUSPENDED', is_online = false, reject_reason = $2, reviewed_by = $3, reviewed_at = now() WHERE id = $1`,
      [d.id, reason, opts.actorUserId ?? null],
    );
    await c.query(
      `UPDATE user_roles SET status = 'REVOKED'
        WHERE user_id = $1 AND status = 'ACTIVE' AND role_id = (SELECT id FROM roles WHERE code = 'DRIVER')`,
      [d.user_id],
    );
    await c.query('UPDATE vehicles SET is_active = false WHERE driver_id = $1 AND is_active', [d.id]);
    await c.query(`INSERT INTO notifications (user_id, kind, title, body) VALUES ($1, 'DRIVER_SUSPENDED', 'حساب رانندگی شما تعلیق شد', $2)`, [d.user_id, reason]);
    return d.user_id;
  });
  if (userId === null) return false;
  await audit(pool, { ...(opts.actorUserId ? { userId: opts.actorUserId } : {}), action: opts.actorUserId ? 'driver.suspend_by_document' : 'driver.auto_suspend', module: 'drivers', recordId: driverId, description: reason });
  return true;
}

/**
 * Suspends APPROVED drivers whose licence, or whose active vehicle's card or insurance, has expired (Tehran calendar day).
 * A driver with a trip in progress is left for the next round.
 */
export async function suspendExpiredDrivers(pool: Pool): Promise<{ suspended: number }> {
  const r = await pool.query(
    `WITH today AS (SELECT (now() AT TIME ZONE 'Asia/Tehran')::date AS d)
     SELECT dr.id,
            CASE
              WHEN dr.license_expires_on < today.d THEN 'گواهینامه منقضی شد'
              WHEN EXISTS (SELECT 1 FROM vehicles v WHERE v.driver_id = dr.id AND v.is_active AND v.card_expires_on < today.d) THEN 'کارت خودرو منقضی شد'
              ELSE 'بیمهٔ خودرو منقضی شد'
            END AS reason
       FROM drivers dr, today
      WHERE dr.status = 'APPROVED'
        AND (dr.license_expires_on < today.d
             OR EXISTS (SELECT 1 FROM vehicles v WHERE v.driver_id = dr.id AND v.is_active
                          AND (v.card_expires_on < today.d OR v.insurance_expires_on < today.d)))
      ORDER BY dr.id LIMIT 100`,
  );
  let suspended = 0;
  for (const row of r.rows as { id: string; reason: string }[]) {
    if (await suspendDriver(pool, row.id, row.reason, { deferIfBusy: true })) suspended++;
  }
  return { suspended };
}

let lastRun = 0;
/** For the background round: runs the expiry check at most once a minute. */
export async function suspendExpiredThrottled(pool: Pool, everyMs = 60_000): Promise<void> {
  if (Date.now() - lastRun < everyMs) return;
  lastRun = Date.now();
  await suspendExpiredDrivers(pool);
}
