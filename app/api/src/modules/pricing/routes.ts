import type { FastifyPluginAsync, FastifyReply } from 'fastify';
import type { Pool, PoolClient } from 'pg';
import { z } from 'zod';
import { audit } from '../core/auth.js';
import { can, canGlobal } from '../core/authz.js';
import { calculateFare, FareError, LIMITS, type PricingPolicy } from './fare.js';

const messages: Record<string, string> = {
  invalid_input: 'اطلاعات واردشده معتبر نیست',
  not_found: 'مورد یافت نشد',
  forbidden: 'دسترسی لازم را ندارید',
  region_inactive: 'این منطقه فعال نیست',
  date_in_past: 'تاریخ شروع نمی‌تواند در گذشته باشد',
  policy_conflict: 'این بازه با سیاست دیگری از همین منطقه هم‌پوشانی دارد',
  no_policy: 'برای این منطقه سیاست قیمت‌گذاری فعالی وجود ندارد',
  invalid_distance: 'مسافت معتبر نیست',
  invalid_duration: 'مدت سفر معتبر نیست',
  invalid_stops: 'تعداد توقف معتبر نیست',
  invalid_discount: 'مبلغ تخفیف معتبر نیست',
  invalid_policy: 'سیاست قیمت‌گذاری این منطقه نامعتبر است؛ با مدیر تماس بگیرید',
};

class Fail extends Error {
  status: number;
  code: string;
  constructor(status: number, code: string) {
    super(code);
    this.status = status;
    this.code = code;
  }
}

function sendError(reply: FastifyReply, err: unknown) {
  if (err instanceof Fail) return reply.code(err.status).send({ error: err.code, message: messages[err.code] ?? err.code });
  if (err instanceof FareError) return reply.code(err.code === 'invalid_policy' ? 500 : 400).send({ error: err.code, message: messages[err.code] });
  throw err;
}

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

const uuid = z.string().uuid();
const money = z.number().int().min(0).max(1_000_000_000);
const regionParam = z.object({ regionId: uuid });
const createSchema = z.object({
  name: z.string().trim().min(2).max(80),
  baseFare: money,
  perKm: money,
  perMinute: money,
  minimumFare: money,
  stopFee: money,
  roundingUnit: z.number().int().min(1).max(100_000).default(1000),
  discountEnabled: z.boolean().default(true),
  vehicleMultipliers: z.record(z.string().min(1).max(30), z.number().min(0.1).max(10)).default({}),
  effectiveFrom: z.string().datetime({ offset: true }).optional(),
});
const estimateSchema = z.object({
  regionId: uuid,
  distanceMeters: z.number().min(0).max(LIMITS.maxDistanceMeters),
  durationMinutes: z.number().min(0).max(LIMITS.maxDurationMinutes),
  stopCount: z.number().int().min(0).max(LIMITS.maxStops).default(0),
  vehicleType: z.string().trim().min(1).max(30).optional(),
});

type PolicyRow = {
  id: string;
  region_id: string;
  name: string;
  version: number;
  base_fare: number;
  per_km: number;
  per_minute: number;
  minimum_fare: number;
  stop_fee: number;
  rounding_unit: number;
  discount_enabled: boolean;
  vehicle_multipliers: Record<string, number>;
  effective_from: Date;
  effective_to: Date | null;
};

const cols = `id, region_id, name, version, base_fare, per_km, per_minute, minimum_fare, stop_fee,
  rounding_unit, discount_enabled, vehicle_multipliers, effective_from, effective_to`;

const toPolicy = (r: PolicyRow): PricingPolicy => ({
  baseFare: r.base_fare,
  perKm: r.per_km,
  perMinute: r.per_minute,
  minimumFare: r.minimum_fare,
  stopFee: r.stop_fee,
  roundingUnit: r.rounding_unit,
  discountEnabled: r.discount_enabled,
  vehicleMultipliers: r.vehicle_multipliers,
});

const policyOut = (r: PolicyRow) => ({
  id: r.id,
  regionId: r.region_id,
  name: r.name,
  version: r.version,
  ...toPolicy(r),
  effectiveFrom: r.effective_from,
  effectiveTo: r.effective_to,
});

export const pricingRoutes: FastifyPluginAsync<{ pool: Pool }> = async (app, { pool }) => {
  app.get('/regions/:regionId/pricing-policies', { preHandler: app.authenticate }, async (req, reply) => {
    const p = regionParam.safeParse(req.params);
    if (!p.success) return sendError(reply, new Fail(400, 'invalid_input'));
    if (!can(req.auth!.grants, 'pricing.view', { type: 'REGION', id: p.data.regionId })) return sendError(reply, new Fail(403, 'forbidden'));
    const r = await pool.query(`SELECT ${cols} FROM pricing_policies WHERE region_id = $1 ORDER BY version DESC`, [p.data.regionId]);
    return { items: (r.rows as PolicyRow[]).map(policyOut) };
  });

  // A new policy closes the one currently in force at its start time (one policy per moment per region).
  app.post('/regions/:regionId/pricing-policies', { preHandler: app.authenticate }, async (req, reply) => {
    const p = regionParam.safeParse(req.params);
    const b = createSchema.safeParse(req.body);
    if (!p.success || !b.success) return sendError(reply, new Fail(400, 'invalid_input'));
    if (!canGlobal(req.auth!.grants, 'pricing.manage')) return sendError(reply, new Fail(403, 'forbidden'));
    const d = b.data;
    try {
      if (d.effectiveFrom && new Date(d.effectiveFrom).getTime() < Date.now() - 60_000) throw new Fail(400, 'date_in_past');
      const row = await withTx(pool, async (c) => {
        const region = await c.query(`SELECT status FROM regions WHERE id = $1 FOR UPDATE`, [p.data.regionId]);
        if (region.rowCount === 0) throw new Fail(404, 'not_found');
        if (region.rows[0].status !== 'ACTIVE') throw new Fail(400, 'region_inactive');

        const start = (await c.query(`SELECT COALESCE($1::timestamptz, now()) AS t`, [d.effectiveFrom ?? null])).rows[0].t as Date;
        await c.query(
          `UPDATE pricing_policies SET effective_to = $2
            WHERE region_id = $1 AND effective_from < $2 AND (effective_to IS NULL OR effective_to > $2)`,
          [p.data.regionId, start],
        );
        const ver = await c.query(`SELECT COALESCE(max(version), 0) + 1 AS v FROM pricing_policies WHERE region_id = $1`, [p.data.regionId]);
        const ins = await c.query(
          `INSERT INTO pricing_policies
             (region_id, name, version, base_fare, per_km, per_minute, minimum_fare, stop_fee, rounding_unit,
              discount_enabled, vehicle_multipliers, effective_from, created_by)
           VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11::jsonb, $12, $13)
           RETURNING ${cols}`,
          [p.data.regionId, d.name, ver.rows[0].v, d.baseFare, d.perKm, d.perMinute, d.minimumFare, d.stopFee, d.roundingUnit,
            d.discountEnabled, JSON.stringify(d.vehicleMultipliers), start, req.auth!.user.id],
        );
        return ins.rows[0] as PolicyRow;
      });
      await audit(pool, { userId: req.auth!.user.id, action: 'pricing.create', module: 'pricing', recordId: row.id });
      return reply.code(201).send(policyOut(row));
    } catch (err) {
      if ((err as { code?: string }).code === '23P01') return sendError(reply, new Fail(409, 'policy_conflict'));
      return sendError(reply, err);
    }
  });

  // Public fare estimate for a signed-in user. No discount input here by design: discounts are applied server-side only.
  app.post('/pricing/estimate', { preHandler: app.authenticate }, async (req, reply) => {
    const b = estimateSchema.safeParse(req.body);
    if (!b.success) return sendError(reply, new Fail(400, 'invalid_input'));
    try {
      const region = await pool.query(`SELECT status FROM regions WHERE id = $1`, [b.data.regionId]);
      if (region.rowCount === 0) throw new Fail(404, 'not_found');
      if (region.rows[0].status !== 'ACTIVE') throw new Fail(400, 'region_inactive');
      const r = await pool.query(
        `SELECT ${cols} FROM pricing_policies WHERE region_id = $1 AND tstzrange(effective_from, effective_to) @> now()`,
        [b.data.regionId],
      );
      if (r.rowCount === 0) throw new Fail(404, 'no_policy');
      const row = r.rows[0] as PolicyRow;
      const quote = calculateFare(toPolicy(row), {
        distanceMeters: b.data.distanceMeters,
        durationMinutes: b.data.durationMinutes,
        stopCount: b.data.stopCount,
        vehicleType: b.data.vehicleType,
      });
      return { policyId: row.id, policyVersion: row.version, currency: 'IRR', total: quote.total, components: quote.components };
    } catch (err) {
      return sendError(reply, err);
    }
  });
};
