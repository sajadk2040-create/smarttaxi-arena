import type { Pool } from 'pg';
import { DEBT_ESCALATE_DAYS } from './debtRules.js';
import { debtSinceIdSql } from './financeDb.js';

/**
 * Tells the global finance viewers (finance managers and admins) which drivers have been in debt for a week or more:
 * one notification with the count, the total and the three oldest.
 * The key is a hash of the debts it lists (each identified by the ledger entry that began it), so the same group is said once;
 * it is said again only when the group changes (a driver crosses the week, or one pays). Nothing happens when nobody qualifies.
 * Region managers are not told: the finance summary behind this is global.
 */
export async function notifyOldDebts(pool: Pool): Promise<{ notified: number }> {
  const r = await pool.query(
    `WITH old AS (
       SELECT u.full_name, -w.balance AS debt, s.id AS since_id,
              ((now() AT TIME ZONE 'Asia/Tehran')::date - (s.created_at AT TIME ZONE 'Asia/Tehran')::date) AS days
         FROM wallets w
         JOIN users u ON u.id = w.user_id
         JOIN ledger_entries s ON s.id = ${debtSinceIdSql('w.user_id')}
        WHERE w.balance < 0 AND EXISTS (SELECT 1 FROM drivers dr WHERE dr.user_id = w.user_id)
     ),
     ranked AS (
       SELECT *, row_number() OVER (ORDER BY days DESC, debt DESC, since_id) AS rn FROM old WHERE days >= $1::int
     ),
     digest AS (
       SELECT count(*)::int AS n, sum(debt)::bigint AS total,
              md5(string_agg(since_id::text, ',' ORDER BY since_id)) AS h,
              string_agg(full_name || ' (' || days || ' روز)', '، ' ORDER BY rn) FILTER (WHERE rn <= 3) AS top
         FROM ranked HAVING count(*) > 0
     ),
     recipients AS (
       SELECT DISTINCT ur.user_id
         FROM user_roles ur
         JOIN roles ro ON ro.id = ur.role_id AND ro.status = 'ACTIVE'
         JOIN role_permissions rp ON rp.role_id = ro.id
         JOIN permissions p ON p.id = rp.permission_id AND p.code = 'finance.view'
        WHERE ur.status = 'ACTIVE' AND ur.scope_type = 'GLOBAL'
     )
     INSERT INTO notifications (user_id, kind, title, body, dedupe_key)
     SELECT rc.user_id, 'DEBT_DIGEST', d.n || ' راننده حداقل ' || $1::int || ' روز بدهکارند',
            'مجموع بدهی ' || (d.total / 10) || ' تومان؛ قدیمی‌ترین‌ها: ' || d.top,
            'debt-digest:' || d.h
       FROM digest d, recipients rc
     ON CONFLICT DO NOTHING`,
    [DEBT_ESCALATE_DAYS],
  );
  return { notified: r.rowCount ?? 0 };
}

let lastRun = 0;
/** For the background round: at most once an hour. */
export async function notifyOldDebtsThrottled(pool: Pool, everyMs = 3_600_000): Promise<void> {
  if (Date.now() - lastRun < everyMs) return;
  lastRun = Date.now();
  await notifyOldDebts(pool);
}
