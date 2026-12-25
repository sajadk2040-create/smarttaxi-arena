import type { FastifyPluginAsync, FastifyReply, FastifyRequest } from 'fastify';
import type { Pool, PoolClient } from 'pg';
import { z } from 'zod';
import { audit } from '../core/auth.js';
import { allowedScopeIds, can } from '../core/authz.js';
import { assignIssue, goOnlineIssue, OFFER_SECONDS, type DriverFacts } from './dispatchRules.js';
import { debtIssueOf, debtVerdict } from './debtRules.js';
import { isOutsideSchedule } from './scheduleDb.js';
import { haversineMeters, LOCATION_FRESH_S } from './trackRules.js';

const messages: Record<string, string> = {
  invalid_input: 'اطلاعات واردشده معتبر نیست',
  not_found: 'مورد یافت نشد',
  forbidden: 'دسترسی لازم را ندارید',
  driver_not_found: 'راننده یافت نشد',
  driver_not_approved: 'راننده هنوز تأیید نشده است',
  driver_wrong_region: 'راننده متعلق به منطقهٔ دیگری است',
  driver_offline: 'راننده آنلاین نیست',
  no_active_vehicle: 'ابتدا یک خودرو را فعال کنید',
  document_expired: 'مدرک راننده یا خودرو منقضی است',
  driver_busy: 'راننده سفر دیگری در جریان دارد',
  has_active_trip: 'تا پایان سفر نمی‌توانید آفلاین شوید',
  cannot_assign: 'در وضعیت فعلی امکان ارجاع این سفر نیست',
  cannot_respond: 'در وضعیت فعلی پاسخ به این سفر ممکن نیست',
  offer_expired: 'مهلت پاسخ به این سفر تمام شده است',
  outside_schedule: 'خارج از ساعت کاری برنامهٔ شما هستید',
  invalid_schedule: 'بازه‌های ساعت کاری هم‌پوشانی دارند',
  invalid_image: 'فایل تصویر معتبر نیست (JPG، PNG یا WebP)',
  image_too_large: 'حجم تصویر بیش از ۳ مگابایت است',
  note_required: 'برای رد کردن، دلیل را بنویسید',
  trip_not_completed: 'فقط سفر پایان‌یافته را می‌توان امتیاز داد',
  rating_closed: 'مهلت امتیازدهی این سفر تمام شده است',
  already_rated: 'قبلاً امتیاز داده‌اید',
  user_not_found: 'کاربری با این شماره پیدا نشد',
  invalid_range: 'بازهٔ تاریخ معتبر نیست (حداکثر ۹۳ روز)',
  invalid_endpoint: 'نشانی سرویس اعلان معتبر نیست',
  too_many_requests: 'کمی صبر کنید و دوباره امتحان کنید',
  trip_taken: 'این سفر را راننده دیگری گرفت',
  trip_cancelled: 'این سفر لغو شد',
  already_decided: 'دربارهٔ این پیشنهاد قبلاً تصمیم گرفته شده است',
  batch_full: 'این راننده به سقف تعداد بسته‌های همزمان رسیده است',
  batch_closed: 'این راننده همهٔ بسته‌هایش را بارگیری کرده و در مسیر تحویل است؛ بستهٔ تازه نمی‌گیرد',
  out_of_order: 'نوبت این مرحله نیست؛ ابتدا توقف قبلیِ برنامهٔ مسیر را انجام دهید',
};

export class Fail extends Error {
  constructor(
    public status: number,
    public code: string,
  ) {
    super(code);
  }
}

export function sendError(reply: FastifyReply, err: unknown) {
  if (err instanceof Fail) return reply.code(err.status).send({ error: err.code, message: messages[err.code] ?? err.code });
  throw err;
}

export async function withTx<T>(pool: Pool, fn: (c: PoolClient) => Promise<T>): Promise<T> {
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
const idParam = z.object({ id: uuid });
const onlineSchema = z.object({ online: z.boolean() });
const assignSchema = z.object({ driverId: uuid });
const reasonSchema = z.object({ reason: z.string().trim().max(200).optional() });
const STATUSES = ['SCHEDULED', 'REQUESTED', 'ASSIGNED', 'ACCEPTED', 'ARRIVED', 'ON_TRIP', 'COMPLETED', 'CANCELLED'] as const;
const listSchema = z.object({
  status: z.enum(STATUSES).optional(),
  regionId: uuid.optional(),
  limit: z.coerce.number().int().min(1).max(100).default(50),
});

const TODAY = `(now() AT TIME ZONE 'Asia/Tehran')::date`;
const ACTIVE = `('ASSIGNED', 'ACCEPTED', 'ARRIVED', 'ON_TRIP')`;

export const tcols = `t.id, t.code, t.region_id, t.status, t.passenger_id, t.driver_id, t.vehicle_id,
  t.origin_title, t.origin_address, ST_Y(t.origin_point) AS origin_lat, ST_X(t.origin_point) AS origin_lng,
  t.destination_title, t.destination_address, ST_Y(t.destination_point) AS dest_lat, ST_X(t.destination_point) AS dest_lng,
  t.estimated_distance_m, t.estimated_duration_min, t.estimated_fare, t.payment_method, t.passenger_note,
  t.requested_at, t.assigned_at, t.assignment_expires_at, t.accepted_at,
  t.arrived_at, t.started_at, t.completed_at, t.actual_distance_m, t.actual_duration_min,
  t.final_fare, t.final_fare_components, t.vehicle_type, t.distance_source, t.scheduled_for,
  t.trip_type, t.recipient_name, t.recipient_phone, t.package_note, t.delivery_arrived_at, t.delivered_at,
  (t.assignment_expires_at IS NOT NULL AND t.assignment_expires_at <= now()) AS offer_expired`;

export type TripRow = {
  trip_type: string;
  recipient_name: string | null;
  recipient_phone: string | null;
  package_note: string | null;
  delivery_arrived_at: Date | null;
  delivered_at: Date | null;
  id: string;
  code: string;
  region_id: string;
  status: string;
  passenger_id: string;
  driver_id: string | null;
  vehicle_id: string | null;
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
  estimated_fare: number;
  payment_method: string;
  passenger_note: string | null;
  requested_at: Date;
  assigned_at: Date | null;
  assignment_expires_at: Date | null;
  accepted_at: Date | null;
  arrived_at: Date | null;
  started_at: Date | null;
  completed_at: Date | null;
  actual_distance_m: number | null;
  actual_duration_min: number | null;
  final_fare: number | null;
  final_fare_components: { code?: string; amount: number }[] | null;
  vehicle_type: string | null;
  distance_source: string | null;
  scheduled_for: Date | null;
  offer_expired: boolean;
};

export const tripOut = (t: TripRow) => ({
  id: t.id,
  code: t.code,
  status: t.status,
  scheduledFor: t.scheduled_for,
  regionId: t.region_id,
  driverId: t.driver_id,
  vehicleId: t.vehicle_id,
  origin: { title: t.origin_title, address: t.origin_address, lat: t.origin_lat, lng: t.origin_lng },
  destination: { title: t.destination_title, address: t.destination_address, lat: t.dest_lat, lng: t.dest_lng },
  estimatedDistanceMeters: t.estimated_distance_m,
  estimatedDurationMinutes: t.estimated_duration_min,
  estimatedFare: t.estimated_fare,
  paymentMethod: t.payment_method,
  passengerNote: t.passenger_note,
  requestedAt: t.requested_at,
  assignedAt: t.assigned_at,
  acceptedAt: t.accepted_at,
  arrivedAt: t.arrived_at,
  startedAt: t.started_at,
  completedAt: t.completed_at,
  vehicleType: t.vehicle_type,
  actualDistanceMeters: t.actual_distance_m,
  actualDurationMinutes: t.actual_duration_min,
  finalFare: t.final_fare,
  finalFareComponents: t.final_fare_components,
  distanceSource: t.distance_source,
  offerExpiresAt: t.status === 'ASSIGNED' ? t.assignment_expires_at : null,
  tripType: t.trip_type,
  recipientName: t.recipient_name,
  recipientPhone: t.recipient_phone,
  packageNote: t.package_note,
  deliveryArrivedAt: t.delivery_arrived_at,
  deliveredAt: t.delivered_at,
});

/** Who receives a delivery is the sender's to share: a driver sees it only after taking the trip, never in an offer. */
export const hideRecipient = <T extends { recipientName: string | null; recipientPhone: string | null }>(t: T): T => ({ ...t, recipientName: null, recipientPhone: null });

type StateRow = {
  id: string;
  user_id: string;
  region_id: string | null;
  status: string;
  is_online: boolean;
  full_name: string;
  mobile: string;
  vehicle_id: string | null;
  plate: string | null;
  brand: string | null;
  model: string | null;
  color: string | null;
  license_ok: boolean;
  vehicle_docs_ok: boolean | null;
  has_active_trip: boolean;
  active_trips: { tripType: string; status: string }[];
  loc_lat: number | null;
  loc_lng: number | null;
  loc_age_s: number | null;
  wallet_balance: string | number;
  debt_limit: string | number | null;
};

/** Unpaid commission at or over the region's ceiling: no new work (a trip in progress can still be finished). */
export const debtIssue = (s: StateRow): string | null => debtIssueOf(Number(s.wallet_balance), s.debt_limit === null ? null : Number(s.debt_limit));
/** How many deliveries a driver of this region may carry at once. */
export async function maxBatchOf(db: Pool | PoolClient, regionId: string): Promise<number> {
  const r = await db.query('SELECT max_batch_trips FROM regions WHERE id = $1', [regionId]);
  return (r.rows[0]?.max_batch_trips as number | undefined) ?? 1;
}

export const debtOfDriver = (s: StateRow) => debtVerdict(Number(s.wallet_balance), s.debt_limit === null ? null : Number(s.debt_limit));

export const factsOf = (s: StateRow): DriverFacts => ({
  status: s.status,
  isOnline: s.is_online,
  regionId: s.region_id,
  hasActiveVehicle: s.vehicle_id !== null,
  documentsValid: s.license_ok && s.vehicle_docs_ok === true,
  hasActiveTrip: s.has_active_trip,
  activeTrips: s.active_trips ?? [],
});

/**
 * Loads drivers with their active vehicle and whether they have a trip in progress.
 * $1 is always `excludeTripId` (a trip that does not count as "busy"); the caller's own parameters start at $2.
 */
export async function loadStates(db: Pool | PoolClient, where: string, args: unknown[], excludeTripId: string | null, lock = false, limit = 50): Promise<StateRow[]> {
  const r = await db.query(
    `SELECT d.id, d.user_id, d.region_id, d.status, d.is_online, u.full_name, u.mobile,
            v.id AS vehicle_id, v.plate, v.brand, v.model, v.color,
            (d.license_expires_on >= ${TODAY}) AS license_ok,
            (v.card_expires_on >= ${TODAY} AND v.insurance_expires_on >= ${TODAY}) AS vehicle_docs_ok,
            EXISTS (SELECT 1 FROM trips t WHERE t.driver_id = d.id AND t.status IN ${ACTIVE}
                       AND t.id IS DISTINCT FROM $1::uuid) AS has_active_trip,
            (SELECT COALESCE(json_agg(json_build_object('tripType', t.trip_type, 'status', t.status)), '[]'::json) FROM trips t
              WHERE t.driver_id = d.id AND t.status IN ${ACTIVE} AND t.id IS DISTINCT FROM $1::uuid) AS active_trips,
            ST_Y(dl.location) AS loc_lat, ST_X(dl.location) AS loc_lng,
            EXTRACT(EPOCH FROM (now() - dl.updated_at))::int AS loc_age_s,
            COALESCE(w.balance, 0) AS wallet_balance,
            COALESCE(rg.driver_debt_limit, CASE WHEN d.region_id IS NULL THEN (SELECT MIN(driver_debt_limit) FROM regions WHERE status = 'ACTIVE') END) AS debt_limit
       FROM drivers d
       JOIN users u ON u.id = d.user_id
       LEFT JOIN wallets w ON w.user_id = d.user_id
       LEFT JOIN regions rg ON rg.id = d.region_id
       LEFT JOIN driver_locations dl ON dl.driver_id = d.id
       LEFT JOIN vehicles v ON v.driver_id = d.id AND v.is_active AND v.status = 'ACTIVE'
      WHERE ${where}
      ORDER BY d.region_id IS NULL, u.full_name
      LIMIT ${Math.trunc(limit)}
      ${lock ? 'FOR UPDATE OF d' : ''}`,
    [excludeTripId, ...args],
  );
  return r.rows as StateRow[];
}

export function addEvent(
  c: PoolClient,
  tripId: string,
  type: string,
  prev: string | null,
  next: string | null,
  actorId: string | null,
  role: string,
  description: string | null,
  meta: object = {},
) {
  return c.query(
    `INSERT INTO trip_events (trip_id, event_type, previous_status, new_status, actor_id, actor_role, description, metadata)
     VALUES ($1, $2, $3, $4, $5, $6, $7, $8::jsonb)`,
    [tripId, type, prev, next, actorId, role, description, JSON.stringify(meta)],
  );
}

/** Puts every assigned trip whose offer ran out back in the queue. Returns how many. */
export async function releaseExpired(pool: Pool): Promise<number> {
  return withTx(pool, async (c) => {
    const r = await c.query(
      `WITH old AS (
         SELECT id, driver_id FROM trips
          WHERE status = 'ASSIGNED' AND assignment_expires_at <= now()
          FOR UPDATE SKIP LOCKED)
       UPDATE trips t
          SET status = 'REQUESTED', driver_id = NULL, vehicle_id = NULL,
              assigned_at = NULL, assignment_expires_at = NULL, assigned_by = NULL
         FROM old WHERE t.id = old.id
       RETURNING t.id, old.driver_id AS prev_driver`,
    );
    for (const row of r.rows as { id: string; prev_driver: string }[]) {
      await addEvent(c, row.id, 'OFFER_EXPIRED', 'ASSIGNED', 'REQUESTED', null, 'SYSTEM', 'مهلت پاسخ راننده تمام شد', { driverId: row.prev_driver });
    }
    return r.rowCount ?? 0;
  });
}

export const dispatchRoutes: FastifyPluginAsync<{ pool: Pool }> = async (app, { pool }) => {
  // expired offers are also released lazily by the endpoints below; this just keeps the queue fresh
  const timer = setInterval(() => {
    releaseExpired(pool).catch(() => undefined);
  }, 15000);
  timer.unref();
  app.addHook('onClose', async () => clearInterval(timer));

  const readTrip = async (id: string) => {
    const r = await pool.query(`SELECT ${tcols} FROM trips t WHERE t.id = $1`, [id]);
    return r.rows[0] as TripRow;
  };

  // ---------- driver: online / offline ----------
  app.get('/drivers/me/availability', { preHandler: app.authenticate }, async (req, reply) => {
    try {
      const [s] = await loadStates(pool, 'd.user_id = $2', [req.auth!.user.id], null);
      if (!s) throw new Fail(404, 'not_found');
      let issue: string | null = goOnlineIssue(factsOf(s));
      if (!issue && (await isOutsideSchedule(pool, s.id))) issue = 'outside_schedule';
      if (!issue) issue = debtIssue(s);
      return { isOnline: s.is_online, canGoOnline: issue === null, issue, hasActiveTrip: s.has_active_trip, debt: debtOfDriver(s) };
    } catch (err) {
      return sendError(reply, err);
    }
  });

  app.post('/drivers/me/online', { preHandler: app.authenticate }, async (req, reply) => {
    const b = onlineSchema.safeParse(req.body);
    if (!b.success) return sendError(reply, new Fail(400, 'invalid_input'));
    const userId = req.auth!.user.id;
    try {
      const driverId = await withTx(pool, async (c) => {
        const [s] = await loadStates(c, 'd.user_id = $2', [userId], null, true);
        if (!s) throw new Fail(404, 'not_found');
        if (b.data.online) {
          const issue = goOnlineIssue(factsOf(s));
          if (issue) throw new Fail(issue === 'driver_not_approved' ? 403 : 409, issue);
          if (await isOutsideSchedule(c, s.id)) throw new Fail(409, 'outside_schedule');
          const debt = debtIssue(s);
          if (debt) throw new Fail(409, debt);
        } else if (s.has_active_trip) {
          throw new Fail(409, 'has_active_trip');
        }
        await c.query('UPDATE drivers SET is_online = $2, online_changed_at = now() WHERE id = $1', [s.id, b.data.online]);
        return s.id;
      });
      await audit(pool, { userId, action: b.data.online ? 'driver.online' : 'driver.offline', module: 'drivers', recordId: driverId });
      return { isOnline: b.data.online };
    } catch (err) {
      return sendError(reply, err);
    }
  });

  // ---------- manager: the queue ----------
  app.get('/trips', { preHandler: app.authenticate }, async (req, reply) => {
    const q = listSchema.safeParse(req.query);
    if (!q.success) return sendError(reply, new Fail(400, 'invalid_input'));
    const allowed = allowedScopeIds(req.auth!.grants, 'trips.view', 'REGION');
    if (allowed !== 'ALL' && allowed.length === 0) return sendError(reply, new Fail(403, 'forbidden'));
    if (q.data.regionId && allowed !== 'ALL' && !allowed.includes(q.data.regionId)) return sendError(reply, new Fail(403, 'forbidden'));
    await releaseExpired(pool);

    const where: string[] = [];
    const args: unknown[] = [];
    if (allowed !== 'ALL') {
      args.push(allowed);
      where.push(`t.region_id = ANY($${args.length}::uuid[])`);
    }
    if (q.data.regionId) {
      args.push(q.data.regionId);
      where.push(`t.region_id = $${args.length}`);
    }
    if (q.data.status) {
      args.push(q.data.status);
      where.push(`t.status = $${args.length}`);
    } else {
      where.push(`t.status IN ('REQUESTED', 'ASSIGNED')`);
    }
    args.push(q.data.limit);
    const r = await pool.query(
      `SELECT ${tcols},
              (SELECT count(*)::int FROM trip_offers o WHERE o.trip_id = t.id AND o.status = 'OFFERED' AND o.expires_at > now()) AS active_offers,
              (t.offers_closed_at IS NOT NULL) AS offers_closed
         FROM trips t WHERE ${where.join(' AND ')} ORDER BY t.requested_at ASC LIMIT $${args.length}`,
      args,
    );
    // activeOffers: drivers who can take it right now; offersClosed: the window ran out and nobody did
    return { items: (r.rows as (TripRow & { active_offers: number; offers_closed: boolean })[]).map((x) => ({ ...tripOut(x), activeOffers: x.active_offers, offersClosed: x.offers_closed })) };
  });

  // ---------- manager: who can take this trip ----------
  app.get('/trips/:id/candidates', { preHandler: app.authenticate }, async (req, reply) => {
    const p = idParam.safeParse(req.params);
    if (!p.success) return sendError(reply, new Fail(400, 'invalid_input'));
    try {
      await releaseExpired(pool);
      const r = await pool.query(`SELECT ${tcols} FROM trips t WHERE t.id = $1`, [p.data.id]);
      if (r.rowCount === 0) throw new Fail(404, 'not_found');
      const t = r.rows[0] as TripRow;
      if (!can(req.auth!.grants, 'trips.manage', { type: 'REGION', id: t.region_id })) throw new Fail(404, 'not_found');
      if (t.status !== 'REQUESTED' && t.status !== 'ASSIGNED') throw new Fail(409, 'cannot_assign');
      const batch = { tripType: t.trip_type, maxBatch: await maxBatchOf(pool, t.region_id) };
      const ds = await loadStates(
        pool,
        `d.status = 'APPROVED' AND d.is_online AND (d.region_id = $2 OR d.region_id IS NULL)`,
        [t.region_id],
        t.id,
      );
      const items = ds
        .filter((s) => assignIssue(factsOf(s), t.region_id, batch) === null && debtIssue(s) === null)
        .map((s) => {
          const fresh = s.loc_lat !== null && s.loc_lng !== null && s.loc_age_s !== null && s.loc_age_s <= LOCATION_FRESH_S;
          return {
            driverId: s.id,
            fullName: s.full_name,
            mobile: s.mobile,
            regionId: s.region_id,
            vehicle: { id: s.vehicle_id, plate: s.plate, brand: s.brand, model: s.model, color: s.color },
            distanceToOriginMeters: fresh
              ? Math.round(haversineMeters({ lat: s.loc_lat!, lng: s.loc_lng! }, { lat: t.origin_lat, lng: t.origin_lng }))
              : null,
            locationAgeSeconds: s.loc_age_s,
          };
        })
        // nearest first; drivers without a fresh position last (stable sort keeps "own region first")
        .sort((a, b) => (a.distanceToOriginMeters ?? Infinity) - (b.distanceToOriginMeters ?? Infinity));
      return { items };
    } catch (err) {
      return sendError(reply, err);
    }
  });

  // ---------- manager: give the trip to a driver ----------
  app.post('/trips/:id/assign', { preHandler: app.authenticate }, async (req: FastifyRequest, reply: FastifyReply) => {
    const p = idParam.safeParse(req.params);
    const b = assignSchema.safeParse(req.body);
    if (!p.success || !b.success) return sendError(reply, new Fail(400, 'invalid_input'));
    const userId = req.auth!.user.id;
    try {
      const tripId = await withTx(pool, async (c) => {
        const r = await c.query(`SELECT ${tcols} FROM trips t WHERE t.id = $1 FOR UPDATE`, [p.data.id]);
        if (r.rowCount === 0) throw new Fail(404, 'not_found');
        const t = r.rows[0] as TripRow;
        if (!can(req.auth!.grants, 'trips.manage', { type: 'REGION', id: t.region_id })) throw new Fail(404, 'not_found');
        if (t.status !== 'REQUESTED' && t.status !== 'ASSIGNED') throw new Fail(409, 'cannot_assign');

        const [s] = await loadStates(c, 'd.id = $2', [b.data.driverId], t.id, true);
        if (!s) throw new Fail(404, 'driver_not_found');
        const issue = assignIssue(factsOf(s), t.region_id, { tripType: t.trip_type, maxBatch: await maxBatchOf(c, t.region_id) }) ?? debtIssue(s);
        if (issue) throw new Fail(409, issue);

        await c.query(
          `UPDATE trips
              SET status = 'ASSIGNED', driver_id = $2, vehicle_id = $3, assigned_at = now(),
                  assignment_expires_at = now() + make_interval(secs => $4::double precision), assigned_by = $5
            WHERE id = $1`,
          [t.id, s.id, s.vehicle_id, OFFER_SECONDS, userId],
        );
        await c.query(`UPDATE trip_offers SET status = 'WITHDRAWN', responded_at = now() WHERE trip_id = $1 AND status = 'OFFERED'`, [t.id]);
        await c.query(`UPDATE batch_proposals SET status = 'WITHDRAWN', decided_at = now() WHERE trip_id = $1 AND status = 'PENDING'`, [t.id]);
        await addEvent(c, t.id, t.status === 'ASSIGNED' ? 'TRIP_REASSIGNED' : 'TRIP_ASSIGNED', t.status, 'ASSIGNED', userId, 'MANAGER', null, {
          driverId: s.id,
          vehicleId: s.vehicle_id,
          previousDriverId: t.driver_id,
          offerSeconds: OFFER_SECONDS,
        });
        return t.id;
      });
      await audit(pool, { userId, action: 'trip.assign', module: 'trips', recordId: tripId });
      return tripOut(await readTrip(tripId));
    } catch (err) {
      const e = err as { code?: string; constraint?: string };
      if (e.code === '23505' && e.constraint === 'trips_one_active_per_driver') return sendError(reply, new Fail(409, 'driver_busy'));
      return sendError(reply, err);
    }
  });

  // ---------- driver: accept or reject the assigned trip ----------
  const respond = (action: 'accept' | 'reject') => async (req: FastifyRequest, reply: FastifyReply) => {
    const p = idParam.safeParse(req.params);
    const b = reasonSchema.safeParse(req.body ?? {});
    if (!p.success || !b.success) return sendError(reply, new Fail(400, 'invalid_input'));
    const userId = req.auth!.user.id;
    try {
      const result = await withTx(pool, async (c) => {
        const d = await c.query('SELECT id, status FROM drivers WHERE user_id = $1', [userId]);
        if (d.rowCount === 0) throw new Fail(404, 'not_found');
        const driverId = d.rows[0].id as string;
        const r = await c.query(`SELECT ${tcols} FROM trips t WHERE t.id = $1 FOR UPDATE`, [p.data.id]);
        if (r.rowCount === 0 || r.rows[0].driver_id !== driverId) throw new Fail(404, 'not_found');
        const t = r.rows[0] as TripRow;
        if (action === 'accept' && d.rows[0].status !== 'APPROVED') throw new Fail(403, 'driver_not_approved');
        if (t.status !== 'ASSIGNED') throw new Fail(409, 'cannot_respond');

        const release = `UPDATE trips SET status = 'REQUESTED', driver_id = NULL, vehicle_id = NULL,
                                assigned_at = NULL, assignment_expires_at = NULL, assigned_by = NULL WHERE id = $1`;
        if (action === 'accept' && t.offer_expired) {
          await c.query(release, [t.id]);
          await addEvent(c, t.id, 'OFFER_EXPIRED', 'ASSIGNED', 'REQUESTED', null, 'SYSTEM', 'مهلت پاسخ راننده تمام شد', { driverId });
          return { id: t.id, expired: true };
        }
        if (action === 'accept') {
          await c.query(`UPDATE trips SET status = 'ACCEPTED', accepted_at = now(), assignment_expires_at = NULL WHERE id = $1`, [t.id]);
          await addEvent(c, t.id, 'TRIP_ACCEPTED', 'ASSIGNED', 'ACCEPTED', userId, 'DRIVER', null, { driverId });
        } else {
          await c.query(release, [t.id]);
          await addEvent(c, t.id, 'TRIP_REJECTED', 'ASSIGNED', 'REQUESTED', userId, 'DRIVER', b.data.reason ?? null, { driverId });
        }
        return { id: t.id, expired: false };
      });
      if (result.expired) return sendError(reply, new Fail(409, 'offer_expired'));
      await audit(pool, { userId, action: `trip.${action}`, module: 'trips', recordId: result.id });
      return tripOut(await readTrip(result.id));
    } catch (err) {
      return sendError(reply, err);
    }
  };
  app.post('/trips/:id/accept', { preHandler: app.authenticate }, respond('accept'));
  app.post('/trips/:id/reject', { preHandler: app.authenticate }, respond('reject'));
};
