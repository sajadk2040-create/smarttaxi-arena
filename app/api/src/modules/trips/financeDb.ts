import type { PoolClient } from 'pg';
import { settlementEntries, type Entry, type PayMethod } from './financeRules.js';

/** Writes entries to the ledger and moves the user wallets, all inside the caller's transaction. */
export async function postEntries(c: PoolClient, entries: Entry[], opts: { tripId?: string | null; note?: string | null; createdBy?: string | null }) {
  // always touch wallets in the same order, so two settlements at once cannot wait on each other forever
  const sorted = [...entries].sort((a, b) => (a.userId ?? '').localeCompare(b.userId ?? ''));
  for (const e of sorted) {
    let after: number | null = null;
    if (e.account === 'USER') {
      const w = await c.query(
        `INSERT INTO wallets (user_id, balance) VALUES ($1, $2)
         ON CONFLICT (user_id) DO UPDATE SET balance = wallets.balance + EXCLUDED.balance, updated_at = now()
         RETURNING balance`,
        [e.userId, e.amount],
      );
      after = Number(w.rows[0].balance);
    }
    await c.query(
      `INSERT INTO ledger_entries (trip_id, account, user_id, kind, amount, balance_after, note, created_by) VALUES ($1, $2, $3, $4, $5, $6, $7, $8)`,
      [opts.tripId ?? null, e.account, e.userId, e.kind, e.amount, after, opts.note ?? null, opts.createdBy ?? null],
    );
  }
}

/** Called when a trip is completed: charges, pays and takes the commission. Returns the commission. */
export async function settleTrip(
  c: PoolClient,
  t: { tripId: string; fare: number; method: string; regionId: string; passengerId: string; driverUserId: string },
): Promise<{ commission: number; bps: number }> {
  const r = await c.query('SELECT commission_bps FROM regions WHERE id = $1', [t.regionId]);
  const bps = Number(r.rows[0]?.commission_bps ?? 1000);
  const entries = settlementEntries({
    fare: t.fare,
    method: (t.method === 'ONLINE' ? 'ONLINE' : 'CASH') as PayMethod,
    bps,
    passengerId: t.passengerId,
    driverUserId: t.driverUserId,
  });
  await postEntries(c, entries, { tripId: t.tripId });
  const commission = entries.filter((e) => e.kind === 'COMMISSION').reduce((s, e) => s + e.amount, 0);
  await c.query('UPDATE trips SET commission_amount = $2, commission_bps = $3 WHERE id = $1', [t.tripId, commission, bps]);
  return { commission, bps };
}

/**
 * SQL for "since when has this user been in debt": the first ledger entry after the last time the balance was not negative.
 * It is derived from the append-only ledger, so no new state or migration is needed. `userExpr` is a column or a $n parameter.
 */
export const debtSinceIdSql = (userExpr: string): string =>
  `(SELECT min(le.id) FROM ledger_entries le WHERE le.user_id = ${userExpr}
      AND le.id > COALESCE((SELECT max(l2.id) FROM ledger_entries l2 WHERE l2.user_id = ${userExpr} AND l2.balance_after >= 0), 0))`;
