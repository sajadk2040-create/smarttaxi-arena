import type { FastifyPluginAsync } from 'fastify';
import type { Pool } from 'pg';
import { z } from 'zod';
import { audit } from '../core/auth.js';
import { allowedScopeIds, can } from '../core/authz.js';
import { assignIssue } from './dispatchRules.js';
import { validWaveSizes, waveTarget } from './offerRules.js';
import { addEvent, debtIssue, Fail, factsOf, loadStates, releaseExpired, sendError, tcols, withTx, type TripRow } from './dispatch.js';
import { suspendExpiredThrottled } from '../drivers/autoSuspend.js';
import { remindExpiringThrottled } from '../drivers/expiryReminders.js';
import { notifyDebtBlockedThrottled, remindDebtsThrottled } from './debtReminders.js';
import { notifyOldDebtsThrottled } from './debtDigest.js';
import { pushPending } from '../push/sender.js';
import { releaseScheduled } from './scheduled.js';
import { loadSlots } from './scheduleDb.js';
import { exceededOnline, isWithinSchedule } from './scheduleRules.js';
import { haversineMeters, LOCATION_FRESH_S } from './trackRules.js';

const toman = (rial: number) => Math.round(rial / 10).toLocaleString('en-US');

type OfferRow = TripRow & {
  offers_started_at: Date | null;
  elapsed_s: number | null;
  window_over: boolean;
  offer_window_seconds: number;
  offer_wave_seconds: number;
  offer_wave_sizes: number[];
  max_batch_trips: number;
  auto_batch: boolean;
  auto_batch_approval: boolean;
};

/**
 * Moves one waiting trip of an AUTO region through its offer waves. Offering is not assigning: the trip stays REQUESTED and
 * several drivers hold it at once; the first to take it (POST /trips/:id/claim) gets it.
 * The first call opens the window (offer_window_seconds). Every offer_wave_seconds the circle widens: by wave n the nearest
 * offer_wave_sizes[n] drivers with a fresh position (counting those already offered, and those who refused) have been offered the trip.
 * When the window runs out the offers close and the trip waits for a manager.
 */
export async function advanceOffers(pool: Pool, tripId: string): Promise<{ offered: number; closed: boolean }> {
  return withTx(pool, async (c) => {
    const r = await c.query(
      `SELECT ${tcols}, t.offers_started_at,
              EXTRACT(EPOCH FROM (now() - t.offers_started_at))::float8 AS elapsed_s,
              (t.offers_ends_at IS NOT NULL AND t.offers_ends_at <= now()) AS window_over,
              rg.offer_window_seconds, rg.offer_wave_seconds, rg.offer_wave_sizes, rg.max_batch_trips, rg.auto_batch, rg.auto_batch_approval
         FROM trips t JOIN regions rg ON rg.id = t.region_id
        WHERE t.id = $1 AND t.status = 'REQUESTED' AND rg.dispatch_mode = 'AUTO' AND t.offers_closed_at IS NULL
        FOR UPDATE OF t SKIP LOCKED`,
      [tripId],
    );
    if (r.rowCount === 0) return { offered: 0, closed: false };
    const t = r.rows[0] as OfferRow;

    let elapsed = t.elapsed_s ?? 0;
    if (t.offers_started_at === null) {
      await c.query(`UPDATE trips SET offers_started_at = now(), offers_ends_at = now() + make_interval(secs => $2::double precision) WHERE id = $1`, [t.id, t.offer_window_seconds]);
      elapsed = 0;
    } else if (t.window_over) {
      await c.query(`UPDATE trips SET offers_closed_at = now() WHERE id = $1`, [t.id]);
      const gone = await c.query(`UPDATE trip_offers SET status = 'EXPIRED', responded_at = now() WHERE trip_id = $1 AND status = 'OFFERED'`, [t.id]);
      await c.query(`UPDATE batch_proposals SET status = 'EXPIRED', decided_at = now() WHERE trip_id = $1 AND status = 'PENDING'`, [t.id]);
      await addEvent(c, t.id, 'OFFER_EXPIRED', 'REQUESTED', 'REQUESTED', null, 'SYSTEM', 'هیچ راننده‌ای سفر را نپذیرفت', { exhausted: true, openOffers: gone.rowCount ?? 0 });
      return { offered: 0, closed: true };
    }

    const sizes = validWaveSizes(t.offer_wave_sizes) ? t.offer_wave_sizes : [3, 5, 8, 12];
    const { wave, size } = waveTarget(elapsed, t.offer_wave_seconds, sizes);
    // offered, refused or proposed: every one of them already counts toward the size of the wave
    const have = await c.query(`SELECT driver_id FROM trip_offers WHERE trip_id = $1 UNION SELECT driver_id FROM batch_proposals WHERE trip_id = $1`, [t.id]);
    const need = size - (have.rowCount ?? 0);
    if (need <= 0) return { offered: 0, closed: false };
    const tried = new Set((have.rows as { driver_id: string }[]).map((x) => x.driver_id));

    // a delivery may also go to a driver who already carries deliveries, when the region allows it (and then within its limit)
    const batch = t.auto_batch && t.trip_type === 'DELIVERY' ? { tripType: t.trip_type, maxBatch: t.max_batch_trips } : undefined;
    const ds = await loadStates(c, `d.status = 'APPROVED' AND d.is_online AND (d.region_id = $2 OR d.region_id IS NULL)`, [t.region_id], t.id, false, 300);
    const eligible = ds
      .filter((s) => !tried.has(s.id) && assignIssue(factsOf(s), t.region_id, batch) === null && debtIssue(s) === null)
      .filter((s) => s.loc_lat !== null && s.loc_lng !== null && s.loc_age_s !== null && s.loc_age_s <= LOCATION_FRESH_S);
    // a driver with a batch is measured from the last pickup still to do (the new parcel is collected after it), a free driver from where the driver is
    const anchors = new Map<string, { lat: number; lng: number }>();
    const busy = eligible.filter((s) => s.has_active_trip).map((s) => s.id);
    if (busy.length > 0) {
      const a = await c.query(
        `SELECT DISTINCT ON (driver_id) driver_id, ST_Y(origin_point) AS lat, ST_X(origin_point) AS lng
           FROM trips WHERE driver_id = ANY($1::uuid[]) AND trip_type = 'DELIVERY' AND status IN ('ACCEPTED', 'ARRIVED')
          ORDER BY driver_id, accepted_at DESC`,
        [busy],
      );
      for (const x of a.rows as { driver_id: string; lat: number; lng: number }[]) anchors.set(x.driver_id, { lat: x.lat, lng: x.lng });
    }
    const ranked = eligible
      .map((s) => ({ s, meters: Math.round(haversineMeters(anchors.get(s.id) ?? { lat: s.loc_lat!, lng: s.loc_lng! }, { lat: t.origin_lat, lng: t.origin_lng })) }))
      .sort((a, b) => a.meters - b.meters)
      .slice(0, need);
    if (ranked.length === 0) return { offered: 0, closed: false };

    const direct: typeof ranked = [];
    const proposed: typeof ranked = [];
    for (const x of ranked) (x.s.has_active_trip && t.auto_batch_approval ? proposed : direct).push(x);

    for (const { s, meters } of direct) {
      await c.query(
        `INSERT INTO trip_offers (trip_id, driver_id, wave, distance_to_origin_m, expires_at)
         SELECT $1::uuid, $2::uuid, $3::smallint, $4::int, offers_ends_at FROM trips WHERE id = $1::uuid`,
        [t.id, s.id, wave, meters],
      );
      await c.query(
        `INSERT INTO notifications (user_id, kind, title, body, trip_id, dedupe_key) VALUES ($1, 'OFFER', 'سفر جدید نزدیک شما', $2, $3, $4)
         ON CONFLICT DO NOTHING`,
        [s.user_id, `از ${t.origin_title} به ${t.destination_title}، ${toman(t.estimated_fare)} تومان`, t.id, `offer:${t.id}:${s.id}`],
      );
    }
    // an offer on top of the driver's batch waits for a manager's approval; the managers are told
    for (const { s, meters } of proposed) {
      const pr = await c.query(
        `INSERT INTO batch_proposals (trip_id, driver_id, region_id, wave, distance_to_anchor_m, expires_at)
         SELECT $1::uuid, $2::uuid, region_id, $3::smallint, $4::int, offers_ends_at FROM trips WHERE id = $1::uuid
         RETURNING id`,
        [t.id, s.id, wave, meters],
      );
      await c.query(
        `INSERT INTO notifications (user_id, kind, title, body, trip_id, dedupe_key)
         SELECT DISTINCT ur.user_id, 'BATCH_PROPOSAL', 'ارجاع چندتایی نیاز به تأیید شما دارد', $2, $1, 'proposal:' || $3::text || ':' || ur.user_id
           FROM user_roles ur
           JOIN roles ro ON ro.id = ur.role_id AND ro.status = 'ACTIVE'
           JOIN role_permissions rp ON rp.role_id = ro.id
           JOIN permissions p ON p.id = rp.permission_id AND p.code = 'trips.manage'
          WHERE ur.status = 'ACTIVE' AND (ur.scope_type = 'GLOBAL' OR (ur.scope_type = 'REGION' AND ur.scope_id = $4))
         ON CONFLICT DO NOTHING`,
        [t.id, `بستهٔ ${t.code} برای افزودن به دور ${s.full_name}`, (pr.rows[0] as { id: string }).id, t.region_id],
      );
    }
    if (direct.length > 0) {
      await addEvent(c, t.id, 'TRIP_OFFERED', 'REQUESTED', 'REQUESTED', null, 'SYSTEM', null, {
        wave,
        driverIds: direct.map((x) => x.s.id),
        distancesMeters: direct.map((x) => x.meters),
      });
    }
    if (proposed.length > 0) {
      await addEvent(c, t.id, 'BATCH_PROPOSED', 'REQUESTED', 'REQUESTED', null, 'SYSTEM', null, { wave, driverIds: proposed.map((x) => x.s.id) });
    }
    return { offered: ranked.length, closed: false };
  });
}

/** One round of automatic dispatch. Returns how many drivers were newly offered a trip. */
export async function runAutoDispatch(pool: Pool): Promise<number> {
  await releaseExpired(pool);
  const r = await pool.query(
    `SELECT t.id FROM trips t JOIN regions r ON r.id = t.region_id
      WHERE t.status = 'REQUESTED' AND r.dispatch_mode = 'AUTO' AND t.offers_closed_at IS NULL
      ORDER BY t.requested_at ASC LIMIT 50`,
  );
  let offered = 0;
  for (const row of r.rows as { id: string }[]) offered += (await advanceOffers(pool, row.id)).offered;
  return offered;
}

/** Sets drivers offline when they are outside their working hours or have been online too long (never during a trip). */
export async function enforceSchedules(pool: Pool, now = new Date()): Promise<number> {
  const r = await pool.query(
    `SELECT d.id, d.online_changed_at FROM drivers d
      WHERE d.is_online
        AND NOT EXISTS (SELECT 1 FROM trips t WHERE t.driver_id = d.id AND t.status IN ('ASSIGNED', 'ACCEPTED', 'ARRIVED', 'ON_TRIP'))`,
  );
  let off = 0;
  for (const d of r.rows as { id: string; online_changed_at: Date | null }[]) {
    const slots = await loadSlots(pool, d.id);
    const since = d.online_changed_at ? new Date(d.online_changed_at) : null;
    if (isWithinSchedule(slots, now) && !exceededOnline(since, now)) continue;
    const u = await pool.query(
      `UPDATE drivers SET is_online = false, online_changed_at = now()
        WHERE id = $1 AND is_online
          AND NOT EXISTS (SELECT 1 FROM trips t WHERE t.driver_id = drivers.id AND t.status IN ('ASSIGNED', 'ACCEPTED', 'ARRIVED', 'ON_TRIP'))`,
      [d.id],
    );
    off += u.rowCount ?? 0;
  }
  return off;
}

const settingsSchema = z
  .object({
    mode: z.enum(['MANUAL', 'AUTO']).optional(),
    offerWindowSeconds: z.number().int().min(30).max(900).optional(),
    offerWaveSeconds: z.number().int().min(5).max(300).optional(),
    offerWaveSizes: z.array(z.number().int().min(1).max(50)).min(1).max(8).optional(),
    maxBatchTrips: z.number().int().min(1).max(8).optional(),
    autoBatch: z.boolean().optional(),
    autoBatchApproval: z.boolean().optional(),
  })
  .refine((o) => Object.keys(o).length > 0);
const regionParam = z.object({ regionId: z.string().uuid() });

type SettingRow = { id: string; name: string; dispatch_mode: string; offer_window_seconds: number; offer_wave_seconds: number; offer_wave_sizes: number[]; max_batch_trips: number; auto_batch: boolean; auto_batch_approval: boolean };
const settingOut = (x: SettingRow) => ({
  id: x.id,
  name: x.name,
  mode: x.dispatch_mode,
  offerWindowSeconds: x.offer_window_seconds,
  offerWaveSeconds: x.offer_wave_seconds,
  offerWaveSizes: x.offer_wave_sizes,
  maxBatchTrips: x.max_batch_trips,
  autoBatch: x.auto_batch,
  autoBatchApproval: x.auto_batch_approval,
});
const SETTING_COLS = 'id, name, dispatch_mode, offer_window_seconds, offer_wave_seconds, offer_wave_sizes, max_batch_trips, auto_batch, auto_batch_approval';

export const autoDispatchRoutes: FastifyPluginAsync<{ pool: Pool }> = async (app, { pool }) => {
  // background round every few seconds; DISPATCH_TICK_MS=0 turns it off (tests call the functions directly)
  const tickMs = Number(process.env.DISPATCH_TICK_MS ?? 5000);
  if (tickMs > 0) {
    let running = false;
    const timer = setInterval(() => {
      if (running) return;
      running = true;
      enforceSchedules(pool)
        .then(() => releaseScheduled(pool))
        .then(() => suspendExpiredThrottled(pool))
        .then(() => remindExpiringThrottled(pool))
        .then(() => remindDebtsThrottled(pool))
        .then(() => notifyDebtBlockedThrottled(pool))
        .then(() => notifyOldDebtsThrottled(pool))
        .then(() => runAutoDispatch(pool))
        .then(() => pushPending(pool))
        .catch(() => undefined)
        .finally(() => {
          running = false;
        });
    }, tickMs);
    timer.unref();
    app.addHook('onClose', async () => clearInterval(timer));
  }

  // regions this manager can switch between manual and automatic dispatch, and how the automatic offers are paced
  app.get('/dispatch/settings', { preHandler: app.authenticate }, async (req, reply) => {
    const allowed = allowedScopeIds(req.auth!.grants, 'trips.manage', 'REGION');
    if (allowed !== 'ALL' && allowed.length === 0) return sendError(reply, new Fail(403, 'forbidden'));
    const r =
      allowed === 'ALL'
        ? await pool.query(`SELECT ${SETTING_COLS} FROM regions WHERE status = 'ACTIVE' ORDER BY name`)
        : await pool.query(`SELECT ${SETTING_COLS} FROM regions WHERE status = 'ACTIVE' AND id = ANY($1::uuid[]) ORDER BY name`, [allowed]);
    return { regions: (r.rows as SettingRow[]).map(settingOut) };
  });

  app.put('/dispatch/settings/:regionId', { preHandler: app.authenticate }, async (req, reply) => {
    const p = regionParam.safeParse(req.params);
    const b = settingsSchema.safeParse(req.body);
    if (!p.success || !b.success) return sendError(reply, new Fail(400, 'invalid_input'));
    if (!can(req.auth!.grants, 'trips.manage', { type: 'REGION', id: p.data.regionId })) return sendError(reply, new Fail(404, 'not_found'));
    const cur = await pool.query(`SELECT ${SETTING_COLS} FROM regions WHERE id = $1`, [p.data.regionId]);
    if (cur.rowCount === 0) return sendError(reply, new Fail(404, 'not_found'));
    const c0 = cur.rows[0] as SettingRow;
    const next = {
      mode: b.data.mode ?? c0.dispatch_mode,
      window: b.data.offerWindowSeconds ?? c0.offer_window_seconds,
      wave: b.data.offerWaveSeconds ?? c0.offer_wave_seconds,
      sizes: b.data.offerWaveSizes ?? c0.offer_wave_sizes,
      batch: b.data.maxBatchTrips ?? c0.max_batch_trips,
      autoBatch: b.data.autoBatch ?? c0.auto_batch,
      autoBatchApproval: b.data.autoBatchApproval ?? c0.auto_batch_approval,
    };
    if (!validWaveSizes(next.sizes) || next.wave > next.window) return sendError(reply, new Fail(400, 'invalid_input'));
    const r = await pool.query(
      `UPDATE regions SET dispatch_mode = $2, offer_window_seconds = $3, offer_wave_seconds = $4, offer_wave_sizes = $5::int[], max_batch_trips = $6, auto_batch = $7, auto_batch_approval = $8 WHERE id = $1 RETURNING ${SETTING_COLS}`,
      [p.data.regionId, next.mode, next.window, next.wave, next.sizes, next.batch, next.autoBatch, next.autoBatchApproval],
    );
    await audit(pool, { userId: req.auth!.user.id, action: 'region.dispatch_settings', module: 'trips', recordId: p.data.regionId, description: JSON.stringify(b.data) });
    return settingOut(r.rows[0] as SettingRow);
  });
};
