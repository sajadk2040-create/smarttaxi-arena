import type { FastifyPluginAsync } from 'fastify';
import type { Pool } from 'pg';
import { z } from 'zod';
import { can } from '../core/authz.js';
import { Fail, sendError, tcols, type TripRow } from './dispatch.js';
import { etaForTrip, scheduleStops, type StopEta } from './etaRules.js';
import { buildPlan, toPlanTrip } from './planRules.js';
import { fetchLeg, routerConfig } from './routing.js';
import { LOCATION_FRESH_S } from './trackRules.js';

export type RoundEtas = { stops: StopEta[]; located: boolean; approximate: boolean };

const cache = new Map<string, { at: number; value: RoundEtas }>();
const CACHE_MS = 10_000; // a page that refreshes every 15 seconds, for several senders, asks the router once

/**
 * When the driver reaches each stop of the round: from the driver's position (when it is fresh) through the stops still to do, in order,
 * with the time spent at each. A leg that the router cannot answer is a straight line, and `approximate` says so.
 */
export async function roundEtas(pool: Pool, driverId: string): Promise<RoundEtas> {
  const r = await pool.query(`SELECT ${tcols} FROM trips t WHERE t.driver_id = $1 AND t.status IN ('ACCEPTED', 'ARRIVED', 'ON_TRIP')`, [driverId]);
  const stops = buildPlan((r.rows as TripRow[]).map(toPlanTrip));
  const loc = await pool.query(
    `SELECT ST_Y(location) AS lat, ST_X(location) AS lng, EXTRACT(EPOCH FROM (now() - updated_at))::int AS age FROM driver_locations WHERE driver_id = $1`,
    [driverId],
  );
  const l = loc.rows[0] as { lat: number; lng: number; age: number } | undefined;
  const pending = stops.filter((s) => !s.done);
  if (!l || l.age > LOCATION_FRESH_S || pending.length === 0) return { stops: scheduleStops(stops, null), located: false, approximate: false };

  const sig = `${driverId}|${l.lat.toFixed(4)},${l.lng.toFixed(4)}|${pending.map((s) => `${s.kind}${s.tripId}`).join(',')}`;
  const hit = cache.get(sig);
  if (hit && Date.now() - hit.at < CACHE_MS) return hit.value;

  const cfg = routerConfig();
  const points = [{ lat: l.lat, lng: l.lng }, ...pending.map((s) => ({ lat: s.lat, lng: s.lng }))];
  const legs = await Promise.all(pending.map((_, i) => fetchLeg(cfg, points[i], points[i + 1])));
  const value: RoundEtas = {
    stops: scheduleStops(stops, legs.map((x) => x.durationMinutes)),
    located: true,
    approximate: legs.some((x) => x.source === 'STRAIGHT_LINE'),
  };
  cache.set(sig, { at: Date.now(), value });
  if (cache.size > 500) for (const [k, v] of cache) if (Date.now() - v.at >= CACHE_MS) cache.delete(k);
  return value;
}

const idParam = z.object({ id: z.string().uuid() });

export const etaRoutes: FastifyPluginAsync<{ pool: Pool }> = async (app, { pool }) => {
  // When will the driver be here, counting the other parcels of the round that come first?
  // For the trip's sender, its driver, or a manager of its region. Only times are given for other people's stops, never their addresses.
  app.get('/trips/:id/eta', { preHandler: app.authenticate }, async (req, reply) => {
    const p = idParam.safeParse(req.params);
    if (!p.success) return sendError(reply, new Fail(400, 'invalid_input'));
    try {
      const r = await pool.query(
        `SELECT t.passenger_id, t.region_id, t.status, t.driver_id, d.user_id AS driver_user_id FROM trips t LEFT JOIN drivers d ON d.id = t.driver_id WHERE t.id = $1`,
        [p.data.id],
      );
      if (r.rowCount === 0) throw new Fail(404, 'not_found');
      const t = r.rows[0] as { passenger_id: string; region_id: string; status: string; driver_id: string | null; driver_user_id: string | null };
      const userId = req.auth!.user.id;
      const allowed = t.passenger_id === userId || t.driver_user_id === userId || can(req.auth!.grants, 'trips.view', { type: 'REGION', id: t.region_id });
      if (!allowed) throw new Fail(404, 'not_found');
      if (t.driver_id === null) return { inRound: false };
      const round = await roundEtas(pool, t.driver_id);
      const mine = etaForTrip(round.stops, p.data.id);
      if (!mine) return { inRound: false }; // an offer not yet accepted, or a finished trip
      return { inRound: true, located: round.located, approximate: round.approximate, ...mine };
    } catch (err) {
      return sendError(reply, err);
    }
  });
};
