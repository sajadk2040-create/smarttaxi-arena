import type { FastifyPluginAsync, FastifyReply, FastifyRequest } from 'fastify';
import type { Pool, PoolClient } from 'pg';
import { z } from 'zod';
import { audit } from '../core/auth.js';
import { can, canGlobal } from '../core/authz.js';
import { resolveRoute, routerConfig } from './routing.js';
import { calculateFare, FareError, LIMITS, type FareComponent, type PricingPolicy } from '../pricing/fare.js';
import { canCancel, tripCode, type TripStatus } from './rules.js';
import { checkScheduledFor, SCHEDULE } from './scheduledRules.js';
import { normalizeMobile } from '../core/mobile.js';
import { newRecipientToken } from './trackPublicRules.js';

const messages: Record<string, string> = {
  invalid_input: 'اطلاعات واردشده معتبر نیست',
  not_found: 'مورد یافت نشد',
  forbidden: 'دسترسی لازم را ندارید',
  unsupported_trip_type: 'فعلاً فقط سفر یک‌طرفه و تحویل بار ثبت می‌شود',
  recipient_required: 'نام و شمارهٔ گیرندهٔ بسته را وارد کنید',
  recipient_phone_invalid: 'شمارهٔ گیرندهٔ بسته معتبر نیست',
  payment_unavailable: 'فعلاً فقط پرداخت نقدی فعال است',
  insufficient_balance: 'موجودی کیف پول برای این سفر کافی نیست',
  origin_outside_service_area: 'مبدأ خارج از محدودهٔ خدمات است',
  region_ambiguous: 'مبدأ در بیش از یک منطقه قرار دارد؛ با پشتیبانی تماس بگیرید',
  no_policy: 'قیمت‌گذاری این منطقه هنوز تنظیم نشده است',
  active_trip_exists: 'شما یک سفر در جریان دارید',
  schedule_invalid: 'زمان رزرو معتبر نیست',
  schedule_too_soon: 'رزرو باید دست‌کم ۳۰ دقیقه جلوتر باشد',
  schedule_too_far: 'رزرو را حداکثر برای ۷ روز آینده می‌توانید ثبت کنید',
  scheduled_limit: 'حداکثر ۵ رزرو فعال می‌توانید داشته باشید',
  cannot_cancel: 'در وضعیت فعلی امکان لغو سفر نیست',
  reason_required: 'دلیل لغو را بنویسید',
  invalid_distance: 'مسافت معتبر نیست',
  invalid_duration: 'مدت سفر معتبر نیست',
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
const place = z.object({
  title: z.string().trim().min(1).max(120),
  address: z.string().trim().min(1).max(300),
  lat: z.number().min(-90).max(90),
  lng: z.number().min(-180).max(180),
});
const createSchema = z.object({
  clientRequestId: uuid,
  tripType: z.enum(['ONE_WAY', 'ROUND_TRIP', 'MULTI_STOP', 'DELIVERY']).default('ONE_WAY'),
  paymentMethod: z.enum(['CASH', 'ONLINE']),
  origin: place,
  destination: place,
  estimatedDistanceMeters: z.number().min(0).max(LIMITS.maxDistanceMeters),
  estimatedDurationMinutes: z.number().min(0).max(LIMITS.maxDurationMinutes),
  vehicleType: z.string().trim().min(1).max(30).optional(),
  passengerNote: z.string().trim().max(300).optional(),
  // for a DELIVERY: who receives the package (the code of the delivery goes to this number)
  recipientName: z.string().trim().min(1).max(80).optional(),
  recipientPhone: z.string().trim().min(5).max(20).optional(),
  packageNote: z.string().trim().max(300).optional(),
  scheduledFor: z.string().datetime({ offset: true }).optional(),
});
const idParam = z.object({ id: uuid });
const cancelSchema = z.object({ reason: z.string().trim().max(200).optional() });
const listQuery = z.object({ active: z.enum(['true', 'false']).optional(), scheduled: z.enum(['true']).optional(), limit: z.coerce.number().int().min(1).max(50).default(20) });

const cols = `t.id, t.code, t.passenger_id, t.region_id, t.status, t.trip_type, t.payment_method,
  t.origin_title, t.origin_address, ST_Y(t.origin_point) AS origin_lat, ST_X(t.origin_point) AS origin_lng,
  t.destination_title, t.destination_address, ST_Y(t.destination_point) AS dest_lat, ST_X(t.destination_point) AS dest_lng,
  t.estimated_distance_m, t.estimated_duration_min, t.vehicle_type, t.estimated_fare, t.fare_components,
  t.passenger_note, t.driver_id, t.vehicle_id, t.requested_at, t.accepted_at, t.arrived_at, t.started_at,
  t.completed_at, t.cancelled_at, t.cancel_reason, t.actual_distance_m, t.actual_duration_min,
  t.final_fare, t.final_fare_components, t.route_source, t.route_exact, t.route_note, t.claimed_distance_m, t.scheduled_for,
  t.recipient_name, t.recipient_phone, t.package_note, t.delivery_arrived_at, t.delivered_at, t.delivery_code, t.delivery_code_sms_ok, t.recipient_token`;

type TripRow = {
  recipient_name: string | null;
  recipient_phone: string | null;
  package_note: string | null;
  delivery_arrived_at: Date | null;
  delivered_at: Date | null;
  delivery_code: string | null;
  delivery_code_sms_ok: boolean | null;
  recipient_token: string | null;
  id: string;
  code: string;
  passenger_id: string;
  region_id: string;
  status: TripStatus;
  trip_type: string;
  payment_method: string;
  origin_title: string;
  origin_address: string;
  origin_lat: number;
  origin_lng: number;
  destination_title: string;
  destination_address: string;
  dest_lat: number;
  dest_lng: number;
  estimated_distance_m: number;
  estimated_duration_min: number;
  vehicle_type: string | null;
  estimated_fare: number;
  fare_components: FareComponent[];
  passenger_note: string | null;
  driver_id: string | null;
  vehicle_id: string | null;
  requested_at: Date;
  accepted_at: Date | null;
  arrived_at: Date | null;
  started_at: Date | null;
  completed_at: Date | null;
  cancelled_at: Date | null;
  cancel_reason: string | null;
  actual_distance_m: number | null;
  actual_duration_min: number | null;
  final_fare: number | null;
  final_fare_components: FareComponent[] | null;
  route_source: string;
  route_exact: boolean;
  route_note: string | null;
  claimed_distance_m: number | null;
  scheduled_for: Date | null;
};

type EventRow = { event_type: string; previous_status: string | null; new_status: string | null; actor_role: string; description: string | null; created_at: Date };

const tripOut = (t: TripRow, events?: EventRow[]) => ({
  id: t.id,
  code: t.code,
  status: t.status,
  scheduledFor: t.scheduled_for,
  tripType: t.trip_type,
  paymentMethod: t.payment_method,
  regionId: t.region_id,
  origin: { title: t.origin_title, address: t.origin_address, lat: t.origin_lat, lng: t.origin_lng },
  destination: { title: t.destination_title, address: t.destination_address, lat: t.dest_lat, lng: t.dest_lng },
  estimatedDistanceMeters: t.estimated_distance_m,
  estimatedDurationMinutes: t.estimated_duration_min,
  vehicleType: t.vehicle_type,
  estimatedFare: t.estimated_fare,
  fareComponents: t.fare_components,
  passengerNote: t.passenger_note,
  driverId: t.driver_id,
  vehicleId: t.vehicle_id,
  requestedAt: t.requested_at,
  acceptedAt: t.accepted_at,
  arrivedAt: t.arrived_at,
  startedAt: t.started_at,
  completedAt: t.completed_at,
  cancelledAt: t.cancelled_at,
  cancelReason: t.cancel_reason,
  actualDistanceMeters: t.actual_distance_m,
  actualDurationMinutes: t.actual_duration_min,
  finalFare: t.final_fare,
  finalFareComponents: t.final_fare_components,
  routeSource: t.route_source,
  routeExact: t.route_exact,
  routeNote: t.route_note,
  claimedDistanceMeters: t.claimed_distance_m,
  recipientName: t.recipient_name,
  recipientPhone: t.recipient_phone,
  packageNote: t.package_note,
  deliveryArrivedAt: t.delivery_arrived_at,
  deliveredAt: t.delivered_at,
  // the sender sees the code from the moment the driver is at the destination: a recipient without a smartphone cannot open the link,
  // so the driver phones the sender and takes the code from them
  deliveryCode: t.trip_type === 'DELIVERY' && t.delivery_arrived_at !== null && t.delivered_at === null ? t.delivery_code : null,
  // the secret of the recipient's page (/t/<token>); the sender shares it
  recipientToken: t.trip_type === 'DELIVERY' ? t.recipient_token : null,
  ...(events
    ? {
        events: events.map((e) => ({
          type: e.event_type,
          previousStatus: e.previous_status,
          newStatus: e.new_status,
          actorRole: e.actor_role,
          description: e.description,
          at: e.created_at,
        })),
      }
    : {}),
});

export const tripRoutes: FastifyPluginAsync<{ pool: Pool }> = async (app, { pool }) => {
  async function eventsOf(tripId: string): Promise<EventRow[]> {
    const r = await pool.query(
      `SELECT event_type, previous_status, new_status, actor_role, description, created_at
         FROM trip_events WHERE trip_id = $1 ORDER BY created_at, id`,
      [tripId],
    );
    return r.rows as EventRow[];
  }

  // ---------- passenger: request a trip ----------
  app.post('/trips', { preHandler: app.authenticate }, async (req: FastifyRequest, reply: FastifyReply) => {
    const grants = req.auth!.grants;
    if (!canGlobal(grants, 'self.trips')) return sendError(reply, new Fail(403, 'forbidden'));
    const body = createSchema.safeParse(req.body);
    if (!body.success) return sendError(reply, new Fail(400, 'invalid_input'));
    const b = body.data;
    const userId = req.auth!.user.id;
    try {
      if (b.tripType !== 'ONE_WAY' && b.tripType !== 'DELIVERY') throw new Fail(400, 'unsupported_trip_type');
      let recipientPhone: string | null = null;
      if (b.tripType === 'DELIVERY') {
        if (!b.recipientName || !b.recipientPhone) throw new Fail(400, 'recipient_required');
        recipientPhone = normalizeMobile(b.recipientPhone);
        if (!recipientPhone) throw new Fail(400, 'recipient_phone_invalid');
      }
      if (b.scheduledFor) {
        const chk = checkScheduledFor(b.scheduledFor);
        if (chk !== 'ok') throw new Fail(422, `schedule_${chk}`);
      }
      const status0 = b.scheduledFor ? 'SCHEDULED' : 'REQUESTED';

      // the same request sent twice (a retry after a network drop) returns the trip it already created
      const again = await pool.query(`SELECT ${cols} FROM trips t WHERE t.passenger_id = $1 AND t.client_request_id = $2`, [userId, b.clientRequestId]);
      if ((again.rowCount ?? 0) > 0) return reply.code(200).send(tripOut(again.rows[0] as TripRow, await eventsOf(again.rows[0].id as string)));

      // the region comes from the origin point, never from the client
      const regions = await pool.query(
        `SELECT DISTINCT r.id
           FROM region_boundaries bd JOIN regions r ON r.id = bd.region_id
          WHERE bd.status = 'ACTIVE' AND r.status = 'ACTIVE'
            AND tstzrange(bd.effective_from, bd.effective_to) @> now()
            AND ST_Covers(bd.geom, ST_SetSRID(ST_MakePoint($1, $2), 4326))`,
        [b.origin.lng, b.origin.lat],
      );
      if (regions.rowCount === 0) throw new Fail(422, 'origin_outside_service_area');
      if ((regions.rowCount ?? 0) > 1) throw new Fail(409, 'region_ambiguous');
      const regionId = regions.rows[0].id as string;

      const pol = await pool.query(
        `SELECT id, base_fare, per_km, per_minute, minimum_fare, stop_fee, rounding_unit, discount_enabled, vehicle_multipliers
           FROM pricing_policies WHERE region_id = $1 AND tstzrange(effective_from, effective_to) @> now()`,
        [regionId],
      );
      if (pol.rowCount === 0) throw new Fail(409, 'no_policy');
      const p = pol.rows[0];
      const policy: PricingPolicy = {
        baseFare: p.base_fare, perKm: p.per_km, perMinute: p.per_minute, minimumFare: p.minimum_fare, stopFee: p.stop_fee,
        roundingUnit: p.rounding_unit, discountEnabled: p.discount_enabled, vehicleMultipliers: p.vehicle_multipliers,
      };
      // the distance is measured here when a router is configured; the client's number is only a claim
      const plan = await resolveRoute(
        { origin: { lat: b.origin.lat, lng: b.origin.lng }, destination: { lat: b.destination.lat, lng: b.destination.lng }, claimedMeters: b.estimatedDistanceMeters, claimedMinutes: b.estimatedDurationMinutes },
        routerConfig(),
      );
      const quote = calculateFare(policy, { distanceMeters: plan.distanceMeters, durationMinutes: plan.durationMinutes, vehicleType: b.vehicleType });

      if (b.paymentMethod === 'ONLINE') {
        const w = await pool.query('SELECT balance FROM wallets WHERE user_id = $1', [userId]);
        if (Number(w.rows[0]?.balance ?? 0) < quote.total) throw new Fail(409, 'insufficient_balance');
      }

      const created = await withTx(pool, async (c) => {
        if (b.scheduledFor) {
          const n = await c.query(`SELECT count(*)::int AS n FROM trips WHERE passenger_id = $1 AND status = 'SCHEDULED'`, [userId]);
          if (n.rows[0].n >= SCHEDULE.maxPerPassenger) throw new Fail(409, 'scheduled_limit');
        }
        for (let attempt = 0; ; attempt++) {
          try {
            const ins = await c.query(
              `INSERT INTO trips
                 (code, client_request_id, passenger_id, region_id, trip_type, payment_method,
                  origin_title, origin_address, origin_point, destination_title, destination_address, destination_point,
                  estimated_distance_m, estimated_duration_min, vehicle_type, pricing_policy_id, estimated_fare, fare_components, passenger_note,
                  route_source, route_exact, route_note, claimed_distance_m, status, scheduled_for,
                  recipient_name, recipient_phone, package_note, recipient_token)
               VALUES ($1, $2, $3, $4, $27, $20,
                       $5, $6, ST_SetSRID(ST_MakePoint($7, $8), 4326), $9, $10, ST_SetSRID(ST_MakePoint($11, $12), 4326),
                       $13, $14, $15, $16, $17, $18::jsonb, $19, $21, $22, $23, $24, $25, $26::timestamptz,
                       $28, $29, $30, $31)
               RETURNING id`,
              [tripCode(), b.clientRequestId, userId, regionId,
                b.origin.title, b.origin.address, b.origin.lng, b.origin.lat,
                b.destination.title, b.destination.address, b.destination.lng, b.destination.lat,
                plan.distanceMeters, plan.durationMinutes, b.vehicleType ?? null, p.id, quote.total,
                JSON.stringify(quote.components), b.passengerNote ?? null, b.paymentMethod,
                plan.source, plan.exact, plan.note, plan.claimedMeters, status0, b.scheduledFor ?? null,
                b.tripType, b.tripType === 'DELIVERY' ? b.recipientName ?? null : null, recipientPhone, b.tripType === 'DELIVERY' ? b.packageNote ?? null : null,
                b.tripType === 'DELIVERY' ? newRecipientToken() : null],
            );
            const id = ins.rows[0].id as string;
            await c.query(
              `INSERT INTO trip_events (trip_id, event_type, new_status, actor_id, actor_role, description, metadata)
               VALUES ($1, $4, $5, $2, 'PASSENGER', $6, $3::jsonb)`,
              [id, userId, JSON.stringify({ regionId, policyId: p.id, estimatedFare: quote.total, routeSource: plan.source, distanceMeters: plan.distanceMeters, ...(b.scheduledFor ? { scheduledFor: b.scheduledFor } : {}) }),
                b.scheduledFor ? 'TRIP_SCHEDULED' : 'TRIP_REQUESTED', status0, b.scheduledFor ? 'رزرو سفر ثبت شد' : 'درخواست سفر ثبت شد'],
            );
            return id;
          } catch (err) {
            // a clash on the random trip code is retried inside the same transaction only before anything else failed
            const e = err as { code?: string; constraint?: string };
            if (e.code === '23505' && e.constraint === 'trips_code_unique' && attempt < 3) {
              await c.query('ROLLBACK');
              await c.query('BEGIN');
              continue;
            }
            throw err;
          }
        }
      });

      await audit(pool, { userId, action: 'trip.request', module: 'trips', recordId: created });
      const row = await pool.query(`SELECT ${cols} FROM trips t WHERE t.id = $1`, [created]);
      return reply.code(201).send(tripOut(row.rows[0] as TripRow, await eventsOf(created)));
    } catch (err) {
      const e = err as { code?: string; constraint?: string };
      if (e.code === '23505' && e.constraint === 'trips_one_active_per_passenger') return sendError(reply, new Fail(409, 'active_trip_exists'));
      if (e.code === '23505' && e.constraint === 'trips_client_request_unique') {
        // two identical requests raced: hand back the winner
        const won = await pool.query(`SELECT ${cols} FROM trips t WHERE t.passenger_id = $1 AND t.client_request_id = $2`, [userId, b.clientRequestId]);
        if ((won.rowCount ?? 0) > 0) return reply.code(200).send(tripOut(won.rows[0] as TripRow, await eventsOf(won.rows[0].id as string)));
      }
      return sendError(reply, err);
    }
  });

  // ---------- passenger: my trips ----------
  app.get('/trips/mine', { preHandler: app.authenticate }, async (req, reply) => {
    const q = listQuery.safeParse(req.query);
    if (!q.success) return sendError(reply, new Fail(400, 'invalid_input'));
    const onlyActive = q.data.active === 'true';
    const onlyScheduled = q.data.scheduled === 'true';
    const r = await pool.query(
      `SELECT ${cols} FROM trips t
        WHERE t.passenger_id = $1 ${onlyScheduled ? `AND t.status = 'SCHEDULED'` : onlyActive ? `AND t.status IN ('REQUESTED','ASSIGNED','ACCEPTED','ARRIVED','ON_TRIP')` : ''}
        ORDER BY ${onlyScheduled ? 't.scheduled_for ASC' : 't.requested_at DESC'} LIMIT $2`,
      [req.auth!.user.id, q.data.limit],
    );
    return { items: (r.rows as TripRow[]).map((t) => tripOut(t)) };
  });

  // ---------- read one trip: its passenger, or a manager of its region ----------
  app.get('/trips/:id', { preHandler: app.authenticate }, async (req, reply) => {
    const p = idParam.safeParse(req.params);
    if (!p.success) return sendError(reply, new Fail(400, 'invalid_input'));
    const r = await pool.query(`SELECT ${cols} FROM trips t WHERE t.id = $1`, [p.data.id]);
    if (r.rowCount === 0) return sendError(reply, new Fail(404, 'not_found'));
    const t = r.rows[0] as TripRow;
    const mine = t.passenger_id === req.auth!.user.id;
    if (!mine && !can(req.auth!.grants, 'trips.view', { type: 'REGION', id: t.region_id })) return sendError(reply, new Fail(404, 'not_found'));
    return tripOut(t, await eventsOf(t.id));
  });

  // ---------- cancel ----------
  app.post('/trips/:id/cancel', { preHandler: app.authenticate }, async (req, reply) => {
    const p = idParam.safeParse(req.params);
    const b = cancelSchema.safeParse(req.body ?? {});
    if (!p.success || !b.success) return sendError(reply, new Fail(400, 'invalid_input'));
    const userId = req.auth!.user.id;
    try {
      const out = await withTx(pool, async (c) => {
        const r = await c.query(`SELECT ${cols} FROM trips t WHERE t.id = $1 FOR UPDATE`, [p.data.id]);
        if (r.rowCount === 0) throw new Fail(404, 'not_found');
        const t = r.rows[0] as TripRow;
        const isPassenger = t.passenger_id === userId;
        const isManager = can(req.auth!.grants, 'trips.manage', { type: 'REGION', id: t.region_id });
        if (!isPassenger && !isManager) throw new Fail(404, 'not_found');
        const actor = isPassenger ? 'passenger' : 'manager';
        if (!canCancel(t.status, actor)) throw new Fail(409, 'cannot_cancel');
        const reason = b.data.reason?.trim() || null;
        if (actor === 'manager' && (!reason || reason.length < 3)) throw new Fail(400, 'reason_required');

        await c.query(
          `UPDATE trips SET status = 'CANCELLED', cancelled_at = now(), cancel_reason = $2, cancelled_by = $3 WHERE id = $1`,
          [t.id, reason, userId],
        );
        await c.query(
          `INSERT INTO trip_events (trip_id, event_type, previous_status, new_status, actor_id, actor_role, description)
           VALUES ($1, 'TRIP_CANCELLED', $2, 'CANCELLED', $3, $4, $5)`,
          [t.id, t.status, userId, actor === 'passenger' ? 'PASSENGER' : 'MANAGER', reason],
        );
        return t.id;
      });
      await audit(pool, { userId, action: 'trip.cancel', module: 'trips', recordId: out });
      const row = await pool.query(`SELECT ${cols} FROM trips t WHERE t.id = $1`, [out]);
      return tripOut(row.rows[0] as TripRow, await eventsOf(out));
    } catch (err) {
      return sendError(reply, err);
    }
  });
};
