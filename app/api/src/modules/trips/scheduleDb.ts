import type { Pool, PoolClient } from 'pg';
import { isWithinSchedule, type Slot } from './scheduleRules.js';

export async function loadSlots(db: Pool | PoolClient, driverId: string): Promise<Slot[]> {
  const r = await db.query('SELECT weekday, start_min, end_min FROM driver_schedules WHERE driver_id = $1 ORDER BY weekday, start_min', [driverId]);
  return (r.rows as { weekday: number; start_min: number; end_min: number }[]).map((x) => ({
    weekday: x.weekday,
    startMinute: x.start_min,
    endMinute: x.end_min,
  }));
}

export async function isOutsideSchedule(db: Pool | PoolClient, driverId: string, now = new Date()): Promise<boolean> {
  return !isWithinSchedule(await loadSlots(db, driverId), now);
}
