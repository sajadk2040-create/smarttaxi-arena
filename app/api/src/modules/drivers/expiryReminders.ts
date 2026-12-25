import type { Pool } from 'pg';

export const REMIND_DAYS = 7;

/**
 * Tells APPROVED drivers, once per expiry date, that their licence, or the card or insurance of their active vehicle,
 * expires within the next 7 days (Tehran calendar day). After the date passes, s025 suspends them.
 * A renewed (changed) date starts a new reminder.
 */
export async function remindExpiringDocuments(pool: Pool): Promise<{ reminded: number }> {
  const r = await pool.query(
    `WITH today AS (SELECT (now() AT TIME ZONE 'Asia/Tehran')::date AS d),
          items AS (
            SELECT dr.user_id, 'LICENSE' AS what, 'گواهینامه' AS label, dr.license_expires_on AS on_date
              FROM drivers dr WHERE dr.status = 'APPROVED'
            UNION ALL
            SELECT dr.user_id, 'VEHICLE_CARD', 'کارت خودرو', v.card_expires_on
              FROM drivers dr JOIN vehicles v ON v.driver_id = dr.id AND v.is_active WHERE dr.status = 'APPROVED'
            UNION ALL
            SELECT dr.user_id, 'INSURANCE', 'بیمهٔ خودرو', v.insurance_expires_on
              FROM drivers dr JOIN vehicles v ON v.driver_id = dr.id AND v.is_active WHERE dr.status = 'APPROVED'
          )
     INSERT INTO notifications (user_id, kind, title, body, dedupe_key)
     SELECT i.user_id, 'EXPIRY_REMINDER', i.label || ' شما به‌زودی منقضی می‌شود',
            CASE WHEN i.on_date = today.d THEN 'امروز منقضی می‌شود' ELSE (i.on_date - today.d) || ' روز دیگر منقضی می‌شود' END
              || '؛ آن را تمدید و اطلاعاتش را به‌روز کنید، وگرنه حساب رانندگی شما تعلیق می‌شود.',
            'expiry:' || i.what || ':' || i.on_date
       FROM items i, today
      WHERE i.on_date >= today.d AND i.on_date <= today.d + $1::int
     ON CONFLICT DO NOTHING`,
    [REMIND_DAYS],
  );
  return { reminded: r.rowCount ?? 0 };
}

let lastRun = 0;
/** For the background round: at most once an hour. */
export async function remindExpiringThrottled(pool: Pool, everyMs = 3_600_000): Promise<void> {
  if (Date.now() - lastRun < everyMs) return;
  lastRun = Date.now();
  await remindExpiringDocuments(pool);
}
