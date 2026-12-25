import { randomInt, timingSafeEqual } from 'node:crypto';
import type { FastifyPluginAsync, FastifyReply, FastifyRequest } from 'fastify';
import type { Pool, PoolClient } from 'pg';
import { z } from 'zod';
import { audit } from '../core/auth.js';
import { smsFromEnv, type SmsSender } from '../core/sms.js';
import { calculateFare, FareError, LIMITS, type PricingPolicy } from '../pricing/fare.js';
import { tcols, tripOut, type TripRow } from './dispatch.js';
import { toPlanTrip, turnIssue } from './planRules.js';
import { firstName, trackUrl } from './trackPublicRules.js';
import { settleTrip } from './financeDb.js';
import { nextProgress, type ProgressAction } from './progressRules.js';

const messages: Record<string, string> = {
  invalid_input: 'اطلاعات واردشده معتبر نیست',
  not_found: 'مورد یافت نشد',
  cannot_progress: 'در وضعیت فعلی این اقدام ممکن نیست',
  invalid_policy: 'سیاست قیمت‌گذاری این سفر نامعتبر است؛ با مدیر تماس بگیرید',
  distance_required: 'مسیر سفر ثبت نشده است؛ مسافت را وارد کنید',
  use_delivery_code: 'این سفر تحویل بار است؛ با کد گیرنده تأیید می‌شود',
  not_delivery: 'این سفر تحویل بار نیست',
  code_not_sent: 'ابتدا رسیدن به مقصد را ثبت کنید تا کد برای گیرنده ارسال شود',
  wrong_code: 'کد واردشده درست نیست',
  too_many_attempts: 'تعداد تلاش‌های ناموفق زیاد شد؛ با مدیر تماس بگیرید',
};

const MAX_CODE_ATTEMPTS = 5;
const FA = '۰۱۲۳۴۵۶۷۸۹';
const AR = '٠١٢٣٤٥٦٧٨٩';
const latinDigits = (t: string) => t.replace(/[۰-۹]/g, (d) => String(FA.indexOf(d))).replace(/[٠-٩]/g, (d) => String(AR.indexOf(d))).replace(/\s/g, '');
const sameCode = (typed: string, real: string | null): boolean => {
  if (real === null) return false;
  const a = Buffer.from(typed);
  const b = Buffer.from(real);
  return a.length === b.length && timingSafeEqual(a, b);
};

class Fail extends Error {
  constructor(
    public status: number,
    public code: string,
  ) {
    super(code);
  }
}

function sendError(reply: FastifyReply, err: unknown) {
  if (err instanceof Fail) return reply.code(err.status).send({ error: err.code, message: messages[err.code] ?? err.code });
  if (err instanceof FareError) return reply.code(500).send({ error: 'invalid_policy', message: messages.invalid_policy });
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

const idParam = z.object({ id: z.string().uuid() });
const completeSchema = z.object({ actualDistanceMeters: z.number().min(0).max(LIMITS.maxDistanceMeters).optional() });
const deliverSchema = z.object({ code: z.string().trim().min(1).max(12) });

export const progressRoutes: FastifyPluginAsync<{ pool: Pool; sms?: SmsSender }> = async (app, opts) => {
  const { pool } = opts;
  const sms = opts.sms ?? smsFromEnv();
  /** Locks the trip and checks it is the signed-in driver's own; anyone else gets a plain 404. */
  async function lockMine(c: PoolClient, userId: string, tripId: string): Promise<TripRow> {
    const d = await c.query('SELECT id FROM drivers WHERE user_id = $1', [userId]);
    if (d.rowCount === 0) throw new Fail(404, 'not_found');
    const r = await c.query(`SELECT ${tcols} FROM trips t WHERE t.id = $1 FOR UPDATE`, [tripId]);
    if (r.rowCount === 0 || r.rows[0].driver_id !== d.rows[0].id) throw new Fail(404, 'not_found');
    return r.rows[0] as TripRow;
  }

  /** With several trips in hand the driver goes in the order of the round: every pickup first, then every drop-off, each in the order the trips were accepted. */
  async function assertTurn(c: PoolClient, t: TripRow, kind: 'PICKUP' | 'DROPOFF'): Promise<void> {
    if (t.driver_id === null) return;
    const r = await c.query(`SELECT ${tcols} FROM trips t WHERE t.driver_id = $1 AND t.status IN ('ACCEPTED', 'ARRIVED', 'ON_TRIP')`, [t.driver_id]);
    const issue = turnIssue((r.rows as TripRow[]).map(toPlanTrip), t.id, kind);
    if (issue) throw new Fail(409, issue);
  }

  const event = (c: PoolClient, tripId: string, type: string, prev: string, next: string, userId: string, meta: object = {}) =>
    c.query(
      `INSERT INTO trip_events (trip_id, event_type, previous_status, new_status, actor_id, actor_role, metadata)
       VALUES ($1, $2, $3, $4, $5, 'DRIVER', $6::jsonb)`,
      [tripId, type, prev, next, userId, JSON.stringify(meta)],
    );

  const readTrip = async (id: string) => tripOut((await pool.query(`SELECT ${tcols} FROM trips t WHERE t.id = $1`, [id])).rows[0] as TripRow);

  const move = (action: Exclude<ProgressAction, 'complete'>) => async (req: FastifyRequest, reply: FastifyReply) => {
    const p = idParam.safeParse(req.params);
    if (!p.success) return sendError(reply, new Fail(400, 'invalid_input'));
    const userId = req.auth!.user.id;
    try {
      let tell: { phone: string; text: string } | null = null;
      const id = await withTx(pool, async (c) => {
        const t = await lockMine(c, userId, p.data.id);
        await assertTurn(c, t, 'PICKUP');
        const to = nextProgress(t.status, action);
        if (!to) throw new Fail(409, 'cannot_progress');
        if (action === 'arrive') await c.query(`UPDATE trips SET status = 'ARRIVED', arrived_at = now() WHERE id = $1`, [t.id]);
        else await c.query(`UPDATE trips SET status = 'ON_TRIP', started_at = now() WHERE id = $1`, [t.id]);
        await event(c, t.id, action === 'arrive' ? 'TRIP_ARRIVED' : 'TRIP_STARTED', t.status, to, userId);
        // the parcel is on its way: the recipient gets the link of the page that follows it (when the site's public address is known)
        if (action === 'start' && t.trip_type === 'DELIVERY' && t.recipient_phone) {
          const x = await c.query(`SELECT t.recipient_token, u.full_name FROM trips t JOIN users u ON u.id = t.passenger_id WHERE t.id = $1`, [t.id]);
          const link = trackUrl(process.env.PUBLIC_BASE_URL, x.rows[0].recipient_token as string);
          if (link) tell = { phone: t.recipient_phone, text: `بسته‌ای از طرف ${firstName(x.rows[0].full_name as string)} برای شما در راه است.\nپیگیری و کد تحویل: ${link}` };
        }
        return t.id;
      });
      if (tell) void sms.send((tell as { phone: string; text: string }).phone, (tell as { phone: string; text: string }).text); // best effort: the sender can share the link too
      await audit(pool, { userId, action: `trip.${action}`, module: 'trips', recordId: id });
      return await readTrip(id);
    } catch (err) {
      return sendError(reply, err);
    }
  };
  app.post('/trips/:id/arrive', { preHandler: app.authenticate }, move('arrive'));
  app.post('/trips/:id/start', { preHandler: app.authenticate }, move('start'));

  /**
   * Closes a trip: the final fare, the money (settleTrip) and the event. A ride's fare comes from the price policy snapshotted on the trip,
   * the GPS track measured by the server (the driver's own number is only the fallback) and the minutes since the start.
   * A delivery has the fixed price it was quoted; its distance is the track when there is one, else the estimate.
   */
  async function finish(c: PoolClient, t: TripRow, userId: string, to: string, reported: number | undefined, delivery: boolean): Promise<string> {
    const m = await c.query(
      `SELECT pricing_policy_id, estimated_fare, fare_components, GREATEST(1, CEIL(EXTRACT(EPOCH FROM (now() - started_at)) / 60))::int AS minutes
         FROM trips WHERE id = $1`,
      [t.id],
    );
    const tr = await c.query(`SELECT count(*)::int AS n, COALESCE(sum(segment_m), 0)::int AS meters FROM trip_track_points WHERE trip_id = $1`, [t.id]);
    const tracked = tr.rows[0] as { n: number; meters: number };
    const useGps = tracked.n >= 2;
    const minutes = m.rows[0].minutes as number;

    let distance: number;
    let source: 'GPS' | 'DRIVER' | 'ESTIMATE';
    let total: number;
    let components: unknown;
    if (delivery) {
      distance = useGps ? tracked.meters : t.estimated_distance_m;
      source = useGps ? 'GPS' : 'ESTIMATE';
      total = Number(m.rows[0].estimated_fare);
      components = m.rows[0].fare_components;
    } else {
      const pol = await c.query(
        `SELECT base_fare, per_km, per_minute, minimum_fare, stop_fee, rounding_unit, discount_enabled, vehicle_multipliers
           FROM pricing_policies WHERE id = $1`,
        [m.rows[0].pricing_policy_id],
      );
      const x = pol.rows[0];
      const policy: PricingPolicy = {
        baseFare: x.base_fare, perKm: x.per_km, perMinute: x.per_minute, minimumFare: x.minimum_fare, stopFee: x.stop_fee,
        roundingUnit: x.rounding_unit, discountEnabled: x.discount_enabled, vehicleMultipliers: x.vehicle_multipliers,
      };
      if (!useGps && reported === undefined) throw new Fail(400, 'distance_required');
      distance = useGps ? tracked.meters : Math.round(reported!);
      source = useGps ? 'GPS' : 'DRIVER';
      const quote = calculateFare(policy, { distanceMeters: distance, durationMinutes: minutes, vehicleType: t.vehicle_type ?? undefined });
      total = quote.total;
      components = quote.components;
    }

    await c.query(
      `UPDATE trips SET status = 'COMPLETED', completed_at = now(), actual_distance_m = $2, actual_duration_min = $3,
              final_fare = $4, final_fare_components = $5::jsonb, distance_source = $6 WHERE id = $1`,
      [t.id, distance, minutes, total, JSON.stringify(components), source],
    );
    const money = await settleTrip(c, { tripId: t.id, fare: total, method: t.payment_method, regionId: t.region_id, passengerId: t.passenger_id, driverUserId: userId });
    await event(c, t.id, 'TRIP_COMPLETED', t.status, to, userId, {
      commission: money.commission,
      paymentMethod: t.payment_method,
      actualDistanceMeters: distance,
      distanceSource: source,
      driverReportedMeters: reported ?? null,
      trackPoints: tracked.n,
      actualDurationMinutes: minutes,
      estimatedFare: t.estimated_fare,
      finalFare: total,
      ...(delivery ? { delivery: true } : {}),
    });
    return t.id;
  }

  app.post('/trips/:id/complete', { preHandler: app.authenticate }, async (req, reply) => {
    const p = idParam.safeParse(req.params);
    const b = completeSchema.safeParse(req.body);
    if (!p.success || !b.success) return sendError(reply, new Fail(400, 'invalid_input'));
    const userId = req.auth!.user.id;
    try {
      const id = await withTx(pool, async (c) => {
        const t = await lockMine(c, userId, p.data.id);
        if (t.trip_type === 'DELIVERY') throw new Fail(409, 'use_delivery_code'); // a delivery ends with the recipient's code
        await assertTurn(c, t, 'DROPOFF');
        const to = nextProgress(t.status, 'complete');
        if (!to) throw new Fail(409, 'cannot_progress');
        return finish(c, t, userId, to, b.data.actualDistanceMeters, false);
      });
      await audit(pool, { userId, action: 'trip.complete', module: 'trips', recordId: id });
      return await readTrip(id);
    } catch (err) {
      return sendError(reply, err);
    }
  });

  // ---------- delivery: the driver is at the destination; the recipient gets a code ----------
  app.post('/trips/:id/arrive-destination', { preHandler: app.authenticate }, async (req, reply) => {
    const p = idParam.safeParse(req.params);
    if (!p.success) return sendError(reply, new Fail(400, 'invalid_input'));
    const userId = req.auth!.user.id;
    try {
      const out = await withTx(pool, async (c) => {
        const t = await lockMine(c, userId, p.data.id);
        if (t.trip_type !== 'DELIVERY') throw new Fail(409, 'not_delivery');
        if (t.status !== 'ON_TRIP') throw new Fail(409, 'cannot_progress');
        await assertTurn(c, t, 'DROPOFF');
        const have = await c.query(`SELECT delivery_code FROM trips WHERE id = $1`, [t.id]);
        let code = have.rows[0].delivery_code as string | null;
        if (code === null) {
          code = String(randomInt(10000, 100000)); // five digits
          await c.query(`UPDATE trips SET delivery_arrived_at = now(), delivery_code = $2, delivery_attempts = 0 WHERE id = $1`, [t.id, code]);
          await event(c, t.id, 'DELIVERY_ARRIVED', t.status, t.status, userId);
          await c.query(
            `INSERT INTO notifications (user_id, kind, title, body, trip_id, dedupe_key)
             VALUES ($1, 'TRIP_AT_DESTINATION', 'راننده به مقصد رسید', 'کد تحویل برای گیرندهٔ بسته ارسال شد', $2, $3) ON CONFLICT DO NOTHING`,
            [t.passenger_id, t.id, `dest:${t.id}`],
          );
        }
        const tk = await c.query(`SELECT recipient_token FROM trips WHERE id = $1`, [t.id]);
        return { id: t.id, code, phone: t.recipient_phone as string, token: tk.rows[0].recipient_token as string | null };
      });
      // the text goes out after the commit (asking again sends the same code again); if it cannot be sent the sender is shown the code to pass on
      const link = trackUrl(process.env.PUBLIC_BASE_URL, out.token ?? '');
      const sent = await sms.send(out.phone, `کد تحویل بار: ${out.code}\nاین کد را فقط پس از دریافت بسته به راننده بدهید.${link ? `\n${link}` : ''}`);
      await pool.query(`UPDATE trips SET delivery_code_sms_ok = $2 WHERE id = $1`, [out.id, sent.ok]);
      await audit(pool, { userId, action: 'trip.arrive_destination', module: 'trips', recordId: out.id });
      return await readTrip(out.id);
    } catch (err) {
      return sendError(reply, err);
    }
  });

  // ---------- delivery: the driver enters the code the recipient gives ----------
  app.post('/trips/:id/deliver', { preHandler: app.authenticate }, async (req, reply) => {
    const p = idParam.safeParse(req.params);
    const b = deliverSchema.safeParse(req.body);
    if (!p.success || !b.success) return sendError(reply, new Fail(400, 'invalid_input'));
    const userId = req.auth!.user.id;
    const typed = latinDigits(b.data.code);
    try {
      type Out = { kind: 'ok'; id: string } | { kind: 'wrong'; left: number } | { kind: 'locked' };
      const out = await withTx<Out>(pool, async (c) => {
        const t = await lockMine(c, userId, p.data.id);
        if (t.trip_type !== 'DELIVERY') throw new Fail(409, 'not_delivery');
        if (t.status !== 'ON_TRIP' || t.delivery_arrived_at === null) throw new Fail(409, 'code_not_sent');
        await assertTurn(c, t, 'DROPOFF');
        const r = await c.query(`SELECT delivery_code, delivery_attempts FROM trips WHERE id = $1`, [t.id]);
        const attempts = r.rows[0].delivery_attempts as number;
        if (attempts >= MAX_CODE_ATTEMPTS) return { kind: 'locked' };
        if (!sameCode(typed, r.rows[0].delivery_code as string | null)) {
          await c.query(`UPDATE trips SET delivery_attempts = delivery_attempts + 1 WHERE id = $1`, [t.id]);
          await event(c, t.id, 'DELIVERY_CODE_WRONG', t.status, t.status, userId, { attempt: attempts + 1 });
          return { kind: 'wrong', left: MAX_CODE_ATTEMPTS - (attempts + 1) };
        }
        await finish(c, t, userId, 'COMPLETED', undefined, true);
        await c.query(`UPDATE trips SET delivered_at = now() WHERE id = $1`, [t.id]);
        await c.query(
          `INSERT INTO notifications (user_id, kind, title, body, trip_id, dedupe_key)
           VALUES ($1, 'TRIP_DELIVERED', 'تحویل با موفقیت انجام شد', $2, $3, $4) ON CONFLICT DO NOTHING`,
          [t.passenger_id, `بسته به ${t.recipient_name ?? 'گیرنده'} تحویل داده شد`, t.id, `delivered:${t.id}`],
        );
        return { kind: 'ok', id: t.id };
      });
      if (out.kind === 'locked') return sendError(reply, new Fail(429, 'too_many_attempts'));
      if (out.kind === 'wrong') return reply.code(400).send({ error: 'wrong_code', message: `${messages.wrong_code}؛ ${out.left} تلاش دیگر باقی مانده است`, attemptsLeft: out.left });
      await audit(pool, { userId, action: 'trip.deliver', module: 'trips', recordId: out.id });
      return await readTrip(out.id);
    } catch (err) {
      return sendError(reply, err);
    }
  });
};
