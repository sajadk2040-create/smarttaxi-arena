import type { FastifyPluginAsync } from 'fastify';
import type { Pool } from 'pg';
import { z } from 'zod';
import { can } from '../core/authz.js';
import { Fail, sendError } from './dispatch.js';
import { fetchLeg, routerConfig, thinCoordinates } from './routing.js';
import { LOCATION_FRESH_S } from './trackRules.js';

const idParam = z.object({ id: z.string().uuid() });

type Row = {
  passenger_id: string;
  region_id: string;
  status: string;
  driver_id: string | null;
  driver_user_id: string | null;
  origin_title: string;
  origin_lat: number;
  origin_lng: number;
  dest_title: string;
  dest_lat: number;
  dest_lng: number;
  loc_lat: number | null;
  loc_lng: number | null;
  loc_age_s: number | null;
};

export const tripMapRoutes: FastifyPluginAsync<{ pool: Pool }> = async (app, { pool }) => {
  // The driver's view of a trip: where it starts and ends, how far the pickup is, and the two roads
  // (driver -> pickup while the driver has not arrived, pickup -> destination always) and the GPS track driven so far.
  // For the trip's driver, its passenger (the driver only once accepted) or a manager of its region.
  app.get('/trips/:id/map', { preHandler: app.authenticate }, async (req, reply) => {
    const p = idParam.safeParse(req.params);
    if (!p.success) return sendError(reply, new Fail(400, 'invalid_input'));
    try {
      const r = await pool.query(
        `SELECT t.passenger_id, t.region_id, t.status, t.driver_id, d.user_id AS driver_user_id,
                t.origin_title, ST_Y(t.origin_point) AS origin_lat, ST_X(t.origin_point) AS origin_lng,
                t.destination_title AS dest_title, ST_Y(t.destination_point) AS dest_lat, ST_X(t.destination_point) AS dest_lng,
                ST_Y(dl.location) AS loc_lat, ST_X(dl.location) AS loc_lng, EXTRACT(EPOCH FROM (now() - dl.updated_at))::int AS loc_age_s
           FROM trips t
           LEFT JOIN drivers d ON d.id = t.driver_id
           LEFT JOIN driver_locations dl ON dl.driver_id = t.driver_id
          WHERE t.id = $1`,
        [p.data.id],
      );
      if (r.rowCount === 0) throw new Fail(404, 'not_found');
      const t = r.rows[0] as Row;
      const isDriver = t.driver_user_id !== null && t.driver_user_id === req.auth!.user.id;
      const isManager = can(req.auth!.grants, 'trips.view', { type: 'REGION', id: t.region_id });
      const isPassenger = t.passenger_id === req.auth!.user.id;
      if (!isDriver && !isManager && !isPassenger) throw new Fail(404, 'not_found');
      // a passenger sees the driver only from the moment the driver has accepted (as in GET /trips/:id/driver)
      const driverVisible = isDriver || isManager || ['ACCEPTED', 'ARRIVED', 'ON_TRIP'].includes(t.status);

      const cfg = routerConfig();
      const origin = { lat: t.origin_lat, lng: t.origin_lng };
      const destination = { lat: t.dest_lat, lng: t.dest_lng };
      const fresh = t.loc_lat !== null && t.loc_lng !== null && t.loc_age_s !== null && t.loc_age_s <= LOCATION_FRESH_S;
      const driverLocation = fresh && driverVisible ? { lat: t.loc_lat as number, lng: t.loc_lng as number, ageSeconds: t.loc_age_s as number } : null;
      const toPickup = ['ASSIGNED', 'ACCEPTED'].includes(t.status); // once the driver has arrived the pickup road no longer matters

      const [pickup, trip] = await Promise.all([toPickup && driverLocation ? fetchLeg(cfg, driverLocation, origin) : Promise.resolve(null), fetchLeg(cfg, origin, destination)]);
      // what has been driven so far: the recorded GPS track of the trip
      let traveled: { distanceMeters: number; coordinates: [number, number][] } | null = null;
      if (['ON_TRIP', 'COMPLETED'].includes(t.status) && driverVisible) {
        const g = await pool.query(
          'SELECT ST_Y(location) AS lat, ST_X(location) AS lng, segment_m FROM trip_track_points WHERE trip_id = $1 ORDER BY id LIMIT 20000',
          [p.data.id],
        );
        if (g.rows.length >= 2) {
          const rows = g.rows as { lat: number; lng: number; segment_m: number }[];
          traveled = {
            distanceMeters: Math.round(rows.reduce((sum, x) => sum + Number(x.segment_m), 0)),
            coordinates: thinCoordinates(rows.map((x) => [x.lng, x.lat] as [number, number]), 800),
          };
        }
      }
      return {
        origin: { title: t.origin_title, ...origin },
        destination: { title: t.dest_title, ...destination },
        driverLocation,
        pickup,
        trip,
        traveled,
      };
    } catch (err) {
      return sendError(reply, err);
    }
  });
};
