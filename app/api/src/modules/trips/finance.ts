import type { FastifyPluginAsync } from 'fastify';
import type { Pool } from 'pg';
import { z } from 'zod';
import { audit } from '../core/auth.js';
import { allowedScopeIds, canGlobal } from '../core/authz.js';
import { Fail, sendError, withTx } from './dispatch.js';
import { debtSinceIdSql, postEntries } from './financeDb.js';
import { debtDays, settledAgainstDebt } from './debtRules.js';
import { MAX_BPS } from './financeRules.js';

const MAX_AMOUNT = 1_000_000_000;
const topupSchema = z.object({
  mobile: z.string().trim().min(5).max(20),
  amount: z.number().int().refine((n) => n !== 0 && Math.abs(n) <= MAX_AMOUNT),
  note: z.string().trim().max(200).optional(),
});
const bpsSchema = z.object({ bps: z.number().int().min(0).max(MAX_BPS) });
const regionParam = z.object({ regionId: z.string().uuid() });
const debtLimitSchema = z.object({ limit: z.number().int().min(0).max(10 * MAX_AMOUNT).nullable() });
const userParam = z.object({ userId: z.string().uuid() });

type EntryRow = { id: string; kind: string; amount: string; balance_after: string | null; note: string | null; trip_id: string | null; created_at: Date };
const entryOut = (e: EntryRow) => ({
  id: Number(e.id),
  kind: e.kind,
  amount: Number(e.amount),
  balanceAfter: e.balance_after === null ? null : Number(e.balance_after),
  // for a driver's earning: how much of it paid down the debt (0 if none)
  settledDebt: e.kind === 'TRIP_EARNING' && e.balance_after !== null ? settledAgainstDebt(Number(e.amount), Number(e.balance_after)) : 0,
  note: e.note,
  tripId: e.trip_id,
  createdAt: e.created_at,
});

export const financeRoutes: FastifyPluginAsync<{ pool: Pool }> = async (app, { pool }) => {
  async function walletOf(userId: string, limit = 30) {
    const w = await pool.query('SELECT balance FROM wallets WHERE user_id = $1', [userId]);
    const e = await pool.query(
      `SELECT id, kind, amount, balance_after, note, trip_id, created_at FROM ledger_entries WHERE user_id = $1 ORDER BY id DESC LIMIT $2`,
      [userId, limit],
    );
    const balance = Number(w.rows[0]?.balance ?? 0);
    let debtSince: Date | null = null;
    if (balance < 0) {
      const d = await pool.query(`SELECT created_at FROM ledger_entries WHERE id = ${debtSinceIdSql('$1')}`, [userId]);
      debtSince = (d.rows[0]?.created_at as Date | undefined) ?? null;
    }
    return { balance, debtSince, debtDays: debtSince ? debtDays(debtSince) : null, entries: (e.rows as EntryRow[]).map(entryOut) };
  }

  // ---------- everyone: my wallet ----------
  app.get('/wallet/me', { preHandler: app.authenticate }, async (req) => walletOf(req.auth!.user.id));

  // ---------- finance managers (global) ----------
  app.get('/finance/users/:userId/wallet', { preHandler: app.authenticate }, async (req, reply) => {
    const p = userParam.safeParse(req.params);
    if (!p.success) return sendError(reply, new Fail(400, 'invalid_input'));
    if (!canGlobal(req.auth!.grants, 'finance.view')) return sendError(reply, new Fail(403, 'forbidden'));
    return walletOf(p.data.userId, 100);
  });

  // top-up (positive) or correction (negative) of one wallet
  app.post('/finance/topups', { preHandler: app.authenticate }, async (req, reply) => {
    const b = topupSchema.safeParse(req.body);
    if (!b.success) return sendError(reply, new Fail(400, 'invalid_input'));
    if (!canGlobal(req.auth!.grants, 'finance.manage')) return sendError(reply, new Fail(403, 'forbidden'));
    try {
      const out = await withTx(pool, async (c) => {
        const u = await c.query('SELECT id, full_name FROM users WHERE mobile = $1', [b.data.mobile]);
        if (u.rowCount === 0) throw new Fail(404, 'user_not_found');
        const userId = u.rows[0].id as string;
        if (b.data.amount < 0) {
          const w = await c.query('SELECT balance FROM wallets WHERE user_id = $1 FOR UPDATE', [userId]);
          if (Number(w.rows[0]?.balance ?? 0) + b.data.amount < 0 && !b.data.note) throw new Fail(400, 'note_required');
        }
        await postEntries(c, [{ account: 'USER', userId, kind: b.data.amount > 0 ? 'TOPUP' : 'ADJUSTMENT', amount: b.data.amount }], {
          note: b.data.note ?? null,
          createdBy: req.auth!.user.id,
        });
        return { userId, fullName: u.rows[0].full_name as string };
      });
      await audit(pool, { userId: req.auth!.user.id, action: b.data.amount > 0 ? 'finance.topup' : 'finance.adjust', module: 'finance', recordId: out.userId, description: String(b.data.amount) });
      return { ...out, ...(await walletOf(out.userId, 5)) };
    } catch (err) {
      return sendError(reply, err);
    }
  });

  // commission rate of a region, in basis points
  app.get('/finance/commission', { preHandler: app.authenticate }, async (req, reply) => {
    const allowed = allowedScopeIds(req.auth!.grants, 'finance.view', 'REGION');
    if (allowed !== 'ALL' && allowed.length === 0) return sendError(reply, new Fail(403, 'forbidden'));
    const r =
      allowed === 'ALL'
        ? await pool.query(`SELECT id, name, commission_bps, driver_debt_limit FROM regions WHERE status = 'ACTIVE' ORDER BY name`)
        : await pool.query(`SELECT id, name, commission_bps, driver_debt_limit FROM regions WHERE status = 'ACTIVE' AND id = ANY($1::uuid[]) ORDER BY name`, [allowed]);
    return { regions: (r.rows as { id: string; name: string; commission_bps: number; driver_debt_limit: string | null }[]).map((x) => ({ id: x.id, name: x.name, bps: x.commission_bps, debtLimit: x.driver_debt_limit === null ? null : Number(x.driver_debt_limit) })) };
  });

  app.put('/finance/commission/:regionId', { preHandler: app.authenticate }, async (req, reply) => {
    const p = regionParam.safeParse(req.params);
    const b = bpsSchema.safeParse(req.body);
    if (!p.success || !b.success) return sendError(reply, new Fail(400, 'invalid_input'));
    if (!canGlobal(req.auth!.grants, 'finance.manage')) return sendError(reply, new Fail(403, 'forbidden'));
    const r = await pool.query('UPDATE regions SET commission_bps = $2 WHERE id = $1 RETURNING id, name, commission_bps', [p.data.regionId, b.data.bps]);
    if (r.rowCount === 0) return sendError(reply, new Fail(404, 'not_found'));
    await audit(pool, { userId: req.auth!.user.id, action: 'finance.commission', module: 'finance', recordId: p.data.regionId, description: String(b.data.bps) });
    return { id: r.rows[0].id, name: r.rows[0].name, bps: r.rows[0].commission_bps };
  });

  // the ceiling of unpaid commission a driver of this region may carry (rials; null = none)
  app.put('/finance/debt-limit/:regionId', { preHandler: app.authenticate }, async (req, reply) => {
    const p = regionParam.safeParse(req.params);
    const b = debtLimitSchema.safeParse(req.body);
    if (!p.success || !b.success) return sendError(reply, new Fail(400, 'invalid_input'));
    if (!canGlobal(req.auth!.grants, 'finance.manage')) return sendError(reply, new Fail(403, 'forbidden'));
    const r = await pool.query('UPDATE regions SET driver_debt_limit = $2 WHERE id = $1 RETURNING id, name, commission_bps, driver_debt_limit', [p.data.regionId, b.data.limit]);
    if (r.rowCount === 0) return sendError(reply, new Fail(404, 'not_found'));
    await audit(pool, { userId: req.auth!.user.id, action: 'finance.debt_limit', module: 'finance', recordId: p.data.regionId, description: String(b.data.limit) });
    const x = r.rows[0] as { id: string; name: string; commission_bps: number; driver_debt_limit: string | null };
    return { id: x.id, name: x.name, bps: x.commission_bps, debtLimit: x.driver_debt_limit === null ? null : Number(x.driver_debt_limit) };
  });

  // the platform's income and who owes money (drivers with unpaid commission have a negative wallet)
  app.get('/finance/summary', { preHandler: app.authenticate }, async (req, reply) => {
    if (!canGlobal(req.auth!.grants, 'finance.view')) return sendError(reply, new Fail(403, 'forbidden'));
    const income = await pool.query(`SELECT COALESCE(sum(amount), 0)::bigint AS total FROM ledger_entries WHERE account = 'PLATFORM'`);
    const wallets = await pool.query(
      `SELECT COALESCE(sum(balance) FILTER (WHERE balance > 0), 0)::bigint AS credit,
              COALESCE(sum(balance) FILTER (WHERE balance < 0), 0)::bigint AS debt,
              (count(*) FILTER (WHERE balance < 0))::int AS debtors
         FROM wallets`,
    );
    const top = await pool.query(
      `SELECT w.user_id, u.full_name, u.mobile, w.balance,
              (SELECT created_at FROM ledger_entries WHERE id = ${debtSinceIdSql('w.user_id')}) AS since
         FROM wallets w JOIN users u ON u.id = w.user_id
        WHERE w.balance < 0 ORDER BY w.balance ASC LIMIT 10`,
    );
    return {
      platformIncome: Number(income.rows[0].total),
      walletCredit: Number(wallets.rows[0].credit),
      walletDebt: Number(wallets.rows[0].debt),
      debtorCount: wallets.rows[0].debtors as number,
      debtors: (top.rows as { user_id: string; full_name: string; mobile: string; balance: string; since: Date | null }[]).map((x) => ({
        userId: x.user_id,
        fullName: x.full_name,
        mobile: x.mobile,
        balance: Number(x.balance),
        debtDays: x.since ? debtDays(x.since) : null,
      })),
    };
  });
};
