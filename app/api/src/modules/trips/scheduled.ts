import type { Pool } from 'pg';
import { addEvent, withTx } from './dispatch.js';
import { SCHEDULE } from './scheduledRules.js';

/**
 * Moves bookings forward. Called by the background round (and by tests).
 *  - a SCHEDULED trip that is due becomes REQUESTED and joins the dispatch queue; if the passenger is in another
 *    active trip right now it stays SCHEDULED and is retried next round;
 *  - a SCHEDULED trip that is long overdue is cancelled by the system.
 * Returns how many trips were released and how many were cancelled.
 */
export async function releaseScheduled(pool: Pool): Promise<{ released: number; cancelled: number }> {
  let released = 0;
  let cancelled = 0;

  const stale = await pool.query(
    `SELECT id FROM trips WHERE status = 'SCHEDULED' AND scheduled_for < now() - make_interval(mins => $1) ORDER BY scheduled_for LIMIT 50`,
    [SCHEDULE.graceMinutes],
  );
  for (const row of stale.rows as { id: string }[]) {
    const did = await withTx(pool, async (c) => {
      const u = await c.query(
        `UPDATE trips SET status = 'CANCELLED', cancelled_at = now(), cancel_reason = 'رزرو در زمان خود اجرا نشد'
          WHERE id = $1 AND status = 'SCHEDULED' RETURNING id`,
        [row.id],
      );
      if (u.rowCount === 0) return false;
      await addEvent(c, row.id, 'TRIP_CANCELLED', 'SCHEDULED', 'CANCELLED', null, 'SYSTEM', 'رزرو در زمان خود اجرا نشد', {});
      return true;
    });
    if (did) cancelled++;
  }

  const due = await pool.query(
    `SELECT id FROM trips WHERE status = 'SCHEDULED' AND scheduled_for <= now() + make_interval(mins => $1) ORDER BY scheduled_for LIMIT 50`,
    [SCHEDULE.releaseLeadMinutes],
  );
  for (const row of due.rows as { id: string }[]) {
    try {
      const did = await withTx(pool, async (c) => {
        const u = await c.query(
          `UPDATE trips SET status = 'REQUESTED', requested_at = now() WHERE id = $1 AND status = 'SCHEDULED' RETURNING id`,
          [row.id],
        );
        if (u.rowCount === 0) return false;
        await addEvent(c, row.id, 'TRIP_RELEASED', 'SCHEDULED', 'REQUESTED', null, 'SYSTEM', 'رزرو فعال شد و در انتظار راننده است', {});
        return true;
      });
      if (did) released++;
    } catch (err) {
      // the passenger has another active trip: try again next round
      if ((err as { code?: string; constraint?: string }).constraint !== 'trips_one_active_per_passenger') throw err;
    }
  }
  return { released, cancelled };
}
