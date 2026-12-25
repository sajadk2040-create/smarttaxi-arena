import type { Pool } from 'pg';
import { DEBT_REMIND_DAYS } from './debtRules.js';
import { debtSinceIdSql } from './financeDb.js';

/**
 * Tells a driver whose wallet is negative how long the debt has lasted, at 3 and at 7 days (Tehran calendar days).
 * Only the highest age reached is said, and each one once per debt: the key holds the ledger entry that began the debt,
 * so a debt that is paid and later returns starts again. Nothing is blocked here; the ceiling (s021) does that.
 */
export async function remindDebts(pool: Pool): Promise<{ reminded: number }> {
  const r = await pool.query(
    `WITH debtors AS (
       SELECT w.user_id, -w.balance AS debt, ${debtSinceIdSql('w.user_id')} AS since_id
         FROM wallets w WHERE w.balance < 0 AND EXISTS (SELECT 1 FROM drivers dr WHERE dr.user_id = w.user_id)
     ),
     aged AS (
       SELECT d.user_id, d.debt, d.since_id,
              ((now() AT TIME ZONE 'Asia/Tehran')::date - (le.created_at AT TIME ZONE 'Asia/Tehran')::date) AS days
         FROM debtors d JOIN ledger_entries le ON le.id = d.since_id
     ),
     due AS (
       SELECT a.*, (SELECT max(t) FROM unnest($1::int[]) AS t WHERE t <= a.days) AS threshold FROM aged a
     )
     INSERT INTO notifications (user_id, kind, title, body, dedupe_key)
     SELECT user_id, 'DEBT_REMINDER', 'بدهی شما ' || days || ' روز است',
            'مانده بدهی ' || (debt / 10) || ' تومان است؛ با درآمد سفرهای کیف پولی کم می‌شود یا با مدیر مالی تسویه کنید.',
            'debt:' || since_id || ':' || threshold
       FROM due WHERE threshold IS NOT NULL
     ON CONFLICT DO NOTHING`,
    [DEBT_REMIND_DAYS],
  );
  return { reminded: r.rowCount ?? 0 };
}

let lastRun = 0;
/** For the background round: at most once an hour. */
export async function remindDebtsThrottled(pool: Pool, everyMs = 3_600_000): Promise<void> {
  if (Date.now() - lastRun < everyMs) return;
  lastRun = Date.now();
  await remindDebts(pool);
}

/**
 * Tells a driver at the moment the debt reaches the region's ceiling why new trips stop: once per debt (the key is the ledger entry
 * that began it). The ceiling is the same one dispatch uses (a driver without a region gets the lowest active ceiling).
 */
export async function notifyDebtBlocked(pool: Pool): Promise<{ notified: number }> {
  const r = await pool.query(
    `WITH d AS (
       SELECT dr.user_id, -w.balance AS debt, ${debtSinceIdSql('dr.user_id')} AS since_id,
              COALESCE(rg.driver_debt_limit, CASE WHEN dr.region_id IS NULL THEN (SELECT MIN(driver_debt_limit) FROM regions WHERE status = 'ACTIVE') END) AS lim
         FROM drivers dr
         JOIN wallets w ON w.user_id = dr.user_id
         LEFT JOIN regions rg ON rg.id = dr.region_id
        WHERE w.balance < 0
     )
     INSERT INTO notifications (user_id, kind, title, body, dedupe_key)
     SELECT user_id, 'DEBT_BLOCKED', 'دریافت سفر متوقف شد: بدهی شما به سقف رسید',
            'بدهی شما ' || (debt / 10) || ' تومان و سقف ' || (lim / 10) || ' تومان است. تا تسویهٔ بدهی (پرداخت به مدیر مالی) سفر جدید نمی‌گیرید و نمی‌توانید آنلاین شوید؛ سفر در جریان را می‌توانید تمام کنید.',
            'debt-blocked:' || since_id
       FROM d WHERE lim IS NOT NULL AND debt >= lim AND since_id IS NOT NULL
     ON CONFLICT DO NOTHING`,
  );
  return { notified: r.rowCount ?? 0 };
}

let lastBlockedRun = 0;
/** For the background round: at most every 30 seconds, since the driver is waiting to know why trips stopped. */
export async function notifyDebtBlockedThrottled(pool: Pool, everyMs = 30_000): Promise<void> {
  if (Date.now() - lastBlockedRun < everyMs) return;
  lastBlockedRun = Date.now();
  await notifyDebtBlocked(pool);
}
