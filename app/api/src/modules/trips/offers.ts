import type { FastifyPluginAsync } from 'fastify';
import type { Pool } from 'pg';
import { z } from 'zod';
import { audit } from '../core/auth.js';
import { can } from '../core/authz.js';
import { assignIssue, batchIssue } from './dispatchRules.js';
import { addEvent, debtIssue, Fail, factsOf, hideRecipient, loadStates, maxBatchOf, sendError, tcols, tripOut, withTx, type TripRow } from './dispatch.js';
import { haversineMeters, LOCATION_FRESH_S } from './trackRules.js';

const idParam = z.object({ id: z.string().uuid() });
const ACTIVE = `('ASSIGNED', 'ACCEPTED', 'ARRIVED', 'ON_TRIP')`;

type OfferedRow = TripRow & {
  fare_components: unknown;
  passenger_name: string;
  passenger_avg: number | null;
  passenger_n: number;
  offer_id: string;
  wave: number;
  offered_at: Date;
  offer_expires_at: Date;
  max_batch: number;
  stored_meters: number | null;
  loc_lat: number | null;
  loc_lng: number | null;
  loc_age_s: number | null;
};

export const offerRoutes: FastifyPluginAsync<{ pool: Pool }> = async (app, { pool }) => {
  // ---------- driver: the trips offered to me right now ----------
  app.get('/drivers/me/offers', { preHandler: app.authenticate }, async (req) => {
    const r = await pool.query(
      `SELECT ${tcols}, t.fare_components, u.full_name AS passenger_name,
              (SELECT round(avg(stars)::numeric, 2)::float8 FROM trip_ratings WHERE rater_role = 'DRIVER' AND ratee_id = t.passenger_id) AS passenger_avg,
              (SELECT count(*)::int FROM trip_ratings WHERE rater_role = 'DRIVER' AND ratee_id = t.passenger_id) AS passenger_n,
              o.id AS offer_id, o.wave, o.offered_at, o.expires_at AS offer_expires_at, o.distance_to_origin_m AS stored_meters, rg.max_batch_trips AS max_batch,
              ST_Y(dl.location) AS loc_lat, ST_X(dl.location) AS loc_lng, EXTRACT(EPOCH FROM (now() - dl.updated_at))::int AS loc_age_s
         FROM trip_offers o
         JOIN drivers d ON d.id = o.driver_id
         JOIN trips t ON t.id = o.trip_id
         JOIN users u ON u.id = t.passenger_id
         LEFT JOIN driver_locations dl ON dl.driver_id = d.id
         JOIN regions rg ON rg.id = t.region_id
        WHERE d.user_id = $1 AND o.status = 'OFFERED' AND o.expires_at > now() AND t.status = 'REQUESTED'`,
      [req.auth!.user.id],
    );
    // a driver in the middle of trips still sees the offers that fit (a delivery within the region's limit while something is still to be
    // collected); the others are hidden until the driver is free
    const mine = await pool.query(`SELECT t.trip_type AS "tripType", t.status FROM trips t JOIN drivers d ON d.id = t.driver_id WHERE d.user_id = $1 AND t.status IN ${ACTIVE}`, [req.auth!.user.id]);
    const active = mine.rows as { tripType: string; status: string }[];
    const items = (r.rows as OfferedRow[])
      .filter((x) => batchIssue(active, { tripType: x.trip_type, maxBatch: x.max_batch }) === null)
      .map((x) => {
        const fresh = x.loc_lat !== null && x.loc_lng !== null && x.loc_age_s !== null && x.loc_age_s <= LOCATION_FRESH_S;
        const meters = fresh ? Math.round(haversineMeters({ lat: x.loc_lat!, lng: x.loc_lng! }, { lat: x.origin_lat, lng: x.origin_lng })) : x.stored_meters;
        return {
          trip: hideRecipient({ ...tripOut(x), fareComponents: x.fare_components, passenger: { fullName: x.passenger_name, ratingAverage: x.passenger_avg, ratingCount: x.passenger_n } }),
          offer: { id: x.offer_id, wave: x.wave, offeredAt: x.offered_at, expiresAt: x.offer_expires_at },
          distanceToOriginMeters: meters,
        };
      })
      // the nearest pickup first
      .sort((a, b) => (a.distanceToOriginMeters ?? Infinity) - (b.distanceToOriginMeters ?? Infinity));
    return { items };
  });

  // ---------- driver: take the trip (the first one to ask gets it) ----------
  app.post('/trips/:id/claim', { preHandler: app.authenticate }, async (req, reply) => {
    const p = idParam.safeParse(req.params);
    if (!p.success) return sendError(reply, new Fail(400, 'invalid_input'));
    const userId = req.auth!.user.id;
    try {
      const tripId = await withTx(pool, async (c) => {
        const d = await c.query('SELECT id, status FROM drivers WHERE user_id = $1', [userId]);
        if (d.rowCount === 0) throw new Fail(404, 'not_found');
        const driver = d.rows[0] as { id: string; status: string };
        if (driver.status !== 'APPROVED') throw new Fail(403, 'driver_not_approved');

        // the trip row is the lock: two drivers asking at once are served one after the other, and the second sees it taken
        const tr = await c.query(`SELECT ${tcols} FROM trips t WHERE t.id = $1 FOR UPDATE`, [p.data.id]);
        if (tr.rowCount === 0) throw new Fail(404, 'not_found');
        const t = tr.rows[0] as TripRow;
        const o = await c.query(`SELECT id, status, wave, (expires_at <= now()) AS over FROM trip_offers WHERE trip_id = $1 AND driver_id = $2 FOR UPDATE`, [t.id, driver.id]);
        if (o.rowCount === 0) throw new Fail(404, 'not_found');
        const offer = o.rows[0] as { id: string; status: string; wave: number; over: boolean };
        if (t.status !== 'REQUESTED') throw new Fail(409, t.status === 'CANCELLED' ? 'trip_cancelled' : 'trip_taken');
        if (offer.status !== 'OFFERED' || offer.over) throw new Fail(409, 'offer_expired');

        const [s] = await loadStates(c, 'd.id = $2', [driver.id], t.id, true);
        if (!s) throw new Fail(404, 'driver_not_found');
        const issue = assignIssue(factsOf(s), t.region_id, { tripType: t.trip_type, maxBatch: await maxBatchOf(c, t.region_id) }) ?? debtIssue(s);
        if (issue) throw new Fail(409, issue);

        await c.query(
          `UPDATE trips
              SET status = 'ACCEPTED', driver_id = $2, vehicle_id = $3, assigned_at = now(), accepted_at = now(),
                  assignment_expires_at = NULL, assigned_by = NULL
            WHERE id = $1`,
          [t.id, s.id, s.vehicle_id],
        );
        // TRIP_ACCEPTED also tells the passenger (the trigger of s016)
        await addEvent(c, t.id, 'TRIP_ACCEPTED', 'REQUESTED', 'ACCEPTED', userId, 'DRIVER', null, { driverId: s.id, vehicleId: s.vehicle_id, via: 'CLAIM', wave: offer.wave });
        await c.query(`UPDATE trip_offers SET status = 'TAKEN', responded_at = now() WHERE id = $1`, [offer.id]);
        await c.query(`UPDATE batch_proposals SET status = 'WITHDRAWN', decided_at = now() WHERE trip_id = $1 AND status = 'PENDING'`, [t.id]);
        const lost = await c.query(`UPDATE trip_offers SET status = 'LOST', responded_at = now() WHERE trip_id = $1 AND status = 'OFFERED' AND id <> $2 RETURNING driver_id`, [t.id, offer.id]);
        if ((lost.rowCount ?? 0) > 0) {
          await c.query(
            `INSERT INTO notifications (user_id, kind, title, body, trip_id, dedupe_key)
             SELECT d.user_id, 'OFFER_WITHDRAWN', 'سفر را راننده دیگری گرفت', $2, $1, 'taken:' || $4::text || ':' || d.id
               FROM drivers d WHERE d.id = ANY($3::uuid[])
             ON CONFLICT DO NOTHING`,
            [t.id, `از ${t.origin_title} به ${t.destination_title}`, (lost.rows as { driver_id: string }[]).map((x) => x.driver_id), t.id],
          );
        }
        return t.id;
      });
      await audit(pool, { userId, action: 'trip.claim', module: 'trips', recordId: tripId });
      const r = await pool.query(`SELECT ${tcols} FROM trips t WHERE t.id = $1`, [tripId]);
      return tripOut(r.rows[0] as TripRow);
    } catch (err) {
      const e = err as { code?: string; constraint?: string };
      if (e.code === '23505' && e.constraint === 'trips_one_active_per_driver') return sendError(reply, new Fail(409, 'driver_busy'));
      return sendError(reply, err);
    }
  });

  // ---------- driver: not this one (it disappears from my list; the others keep it) ----------
  app.post('/trips/:id/decline', { preHandler: app.authenticate }, async (req, reply) => {
    const p = idParam.safeParse(req.params);
    if (!p.success) return sendError(reply, new Fail(400, 'invalid_input'));
    const r = await pool.query(
      `UPDATE trip_offers o SET status = 'REJECTED', responded_at = now()
        FROM drivers d WHERE d.id = o.driver_id AND d.user_id = $1 AND o.trip_id = $2 AND o.status = 'OFFERED'`,
      [req.auth!.user.id, p.data.id],
    );
    if ((r.rowCount ?? 0) === 0) return sendError(reply, new Fail(404, 'not_found'));
    return { declined: true };
  });

  // ---------- manager: the window ran out and nobody took it; offer it again from the start ----------
  app.post('/trips/:id/redispatch', { preHandler: app.authenticate }, async (req, reply) => {
    const p = idParam.safeParse(req.params);
    if (!p.success) return sendError(reply, new Fail(400, 'invalid_input'));
    const userId = req.auth!.user.id;
    try {
      await withTx(pool, async (c) => {
        const tr = await c.query(`SELECT ${tcols} FROM trips t WHERE t.id = $1 FOR UPDATE`, [p.data.id]);
        if (tr.rowCount === 0) throw new Fail(404, 'not_found');
        const t = tr.rows[0] as TripRow;
        if (!can(req.auth!.grants, 'trips.manage', { type: 'REGION', id: t.region_id })) throw new Fail(404, 'not_found');
        if (t.status !== 'REQUESTED') throw new Fail(409, 'cannot_assign');
        await c.query(`DELETE FROM trip_offers WHERE trip_id = $1`, [t.id]);
        await c.query(`DELETE FROM batch_proposals WHERE trip_id = $1`, [t.id]);
        await c.query(`UPDATE trips SET offers_started_at = NULL, offers_ends_at = NULL, offers_closed_at = NULL WHERE id = $1`, [t.id]);
        await addEvent(c, t.id, 'OFFERS_RESTARTED', 'REQUESTED', 'REQUESTED', userId, 'MANAGER', null, {});
      });
      await audit(pool, { userId, action: 'trip.redispatch', module: 'trips', recordId: p.data.id });
      return { restarted: true };
    } catch (err) {
      return sendError(reply, err);
    }
  });
};
