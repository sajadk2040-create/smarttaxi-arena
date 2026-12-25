import type { FastifyPluginAsync } from 'fastify';
import type { Pool } from 'pg';
import { z } from 'zod';
import { can } from '../core/authz.js';
import { Fail, sendError, withTx } from './dispatch.js';
import { judgeFix, LOCATION_FRESH_S, type Fix } from './trackRules.js';

const locSchema = z.object({
  lat: z.number().min(-90).max(90),
  lng: z.number().min(-180).max(180),
  accuracyMeters: z.number().min(0).max(100000).optional(),
});
const idParam = z.object({ id: z.string().uuid() });

export const trackingRoutes: FastifyPluginAsync<{ pool: Pool }> = async (app, { pool }) => {
  // ---------- driver: "I am here" ----------
  // Always updates the driver's latest position; while a trip is ON_TRIP it also extends the trip's GPS track.
  app.post('/drivers/me/location', { preHandler: app.authenticate }, async (req, reply) => {
    const b = locSchema.safeParse(req.body);
    if (!b.success) return sendError(reply, new Fail(400, 'invalid_input'));
    const userId = req.auth!.user.id;
    const { lat, lng } = b.data;
    const accuracy = b.data.accuracyMeters ?? null;
    try {
      const out = await withTx(pool, async (c) => {
        const d = await c.query('SELECT id, status FROM drivers WHERE user_id = $1', [userId]);
        if (d.rowCount === 0) throw new Fail(404, 'not_found');
        if (d.rows[0].status !== 'APPROVED') throw new Fail(403, 'driver_not_approved');
        const driverId = d.rows[0].id as string;

        await c.query(
          `INSERT INTO driver_locations (driver_id, location, accuracy_m, updated_at)
           VALUES ($1, ST_SetSRID(ST_MakePoint($2, $3), 4326), $4, now())
           ON CONFLICT (driver_id) DO UPDATE SET location = EXCLUDED.location, accuracy_m = EXCLUDED.accuracy_m, updated_at = now()`,
          [driverId, lng, lat, accuracy],
        );

        // lock the trips so a concurrent "complete" never reads a half-written track; with several parcels on board each trip gets the position
        const trips = await c.query(`SELECT id FROM trips WHERE driver_id = $1 AND status = 'ON_TRIP' ORDER BY accepted_at FOR UPDATE`, [driverId]);
        if (trips.rowCount === 0) return { recorded: true, tracked: false as const };

        const now = new Date();
        let first: { recorded: true; tracked: true; segmentMeters: number } | null = null;
        let refused: { recorded: true; tracked: false; reason: string } | null = null;
        for (const row of trips.rows as { id: string }[]) {
          const p = await c.query(
            `SELECT ST_Y(location) AS lat, ST_X(location) AS lng, recorded_at FROM trip_track_points WHERE trip_id = $1 ORDER BY id DESC LIMIT 1`,
            [row.id],
          );
          const prev: Fix | null = p.rowCount ? { lat: p.rows[0].lat, lng: p.rows[0].lng, at: new Date(p.rows[0].recorded_at) } : null;
          const decision = judgeFix(prev, { lat, lng, at: now }, accuracy);
          if (!decision.accepted) {
            refused = { recorded: true, tracked: false, reason: decision.reason };
            continue;
          }
          await c.query(
            `INSERT INTO trip_track_points (trip_id, location, accuracy_m, recorded_at, segment_m)
             VALUES ($1, ST_SetSRID(ST_MakePoint($2, $3), 4326), $4, $5::timestamptz, $6)`,
            [row.id, lng, lat, accuracy, now.toISOString(), decision.segmentMeters],
          );
          first ??= { recorded: true, tracked: true, segmentMeters: Math.round(decision.segmentMeters) };
        }
        return first ?? refused ?? { recorded: true, tracked: false as const };
      });
      return out;
    } catch (err) {
      return sendError(reply, err);
    }
  });

  // ---------- passenger (or manager): who is coming and where are they ----------
  app.get('/trips/:id/driver', { preHandler: app.authenticate }, async (req, reply) => {
    const p = idParam.safeParse(req.params);
    if (!p.success) return sendError(reply, new Fail(400, 'invalid_input'));
    try {
      const t = await pool.query('SELECT passenger_id, region_id, status, driver_id, vehicle_id FROM trips WHERE id = $1', [p.data.id]);
      if (t.rowCount === 0) throw new Fail(404, 'not_found');
      const trip = t.rows[0] as { passenger_id: string; region_id: string; status: string; driver_id: string | null; vehicle_id: string | null };
      const mine = trip.passenger_id === req.auth!.user.id;
      if (!mine && !can(req.auth!.grants, 'trips.view', { type: 'REGION', id: trip.region_id })) throw new Fail(404, 'not_found');
      if (!trip.driver_id || !['ACCEPTED', 'ARRIVED', 'ON_TRIP'].includes(trip.status)) return { driver: null, location: null };

      const r = await pool.query(
        `SELECT u.full_name, v.plate, v.brand, v.model, v.color,
                ST_Y(dl.location) AS lat, ST_X(dl.location) AS lng,
                EXTRACT(EPOCH FROM (now() - dl.updated_at))::int AS age_s
           FROM drivers d
           JOIN users u ON u.id = d.user_id
           LEFT JOIN vehicles v ON v.id = $2
           LEFT JOIN driver_locations dl ON dl.driver_id = d.id
          WHERE d.id = $1`,
        [trip.driver_id, trip.vehicle_id],
      );
      const x = r.rows[0] as {
        full_name: string; plate: string | null; brand: string | null; model: string | null; color: string | null;
        lat: number | null; lng: number | null; age_s: number | null;
      };
      const rt = await pool.query(
        `SELECT count(*)::int AS n, round(avg(stars)::numeric, 2)::float8 AS avg
           FROM trip_ratings WHERE rater_role = 'PASSENGER' AND ratee_id = (SELECT user_id FROM drivers WHERE id = $1)`,
        [trip.driver_id],
      );
      return {
        driver: {
          fullName: x.full_name,
          vehicle: { plate: x.plate, brand: x.brand, model: x.model, color: x.color },
          rating: { average: rt.rows[0].avg as number | null, count: rt.rows[0].n as number },
        },
        location: x.lat !== null && x.lng !== null && x.age_s !== null && x.age_s <= LOCATION_FRESH_S ? { lat: x.lat, lng: x.lng, ageSeconds: x.age_s } : null,
      };
    } catch (err) {
      return sendError(reply, err);
    }
  });
};
