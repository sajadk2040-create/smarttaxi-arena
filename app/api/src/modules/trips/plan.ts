import type { FastifyPluginAsync } from 'fastify';
import type { Pool } from 'pg';
import { hideRecipient, releaseExpired, tcols, tripOut, type TripRow } from './dispatch.js';
import { roundEtas } from './eta.js';
import { buildPlan, currentTripId, toPlanTrip } from './planRules.js';

const ACTIVE = `('ASSIGNED', 'ACCEPTED', 'ARRIVED', 'ON_TRIP')`;

type PlanRow = TripRow & { fare_components: unknown; passenger_name: string; passenger_mobile: string; passenger_avg: number | null; passenger_n: number };

export async function loadDriverTrips(pool: Pool, userId: string): Promise<PlanRow[]> {
  const r = await pool.query(
    `SELECT ${tcols}, t.fare_components, u.full_name AS passenger_name, u.mobile AS passenger_mobile,
            (SELECT round(avg(stars)::numeric, 2)::float8 FROM trip_ratings WHERE rater_role = 'DRIVER' AND ratee_id = t.passenger_id) AS passenger_avg,
            (SELECT count(*)::int FROM trip_ratings WHERE rater_role = 'DRIVER' AND ratee_id = t.passenger_id) AS passenger_n
       FROM trips t JOIN drivers d ON d.id = t.driver_id JOIN users u ON u.id = t.passenger_id
      WHERE d.user_id = $1 AND t.status IN ${ACTIVE}
      ORDER BY t.accepted_at NULLS LAST, t.code`,
    [userId],
  );
  return r.rows as PlanRow[];
}

/** The driver's view of one trip: who the passenger is, how the price is made up, and the recipient only after the trip is taken. */
export const driverView = (x: PlanRow) => {
  // for a delivery taken by this driver the sender's number is shared: if the recipient has no smartphone the driver phones the sender for the code
  const mobile = x.trip_type === 'DELIVERY' && x.status !== 'ASSIGNED' ? { mobile: x.passenger_mobile } : {};
  const out = { ...tripOut(x), fareComponents: x.fare_components, passenger: { fullName: x.passenger_name, ratingAverage: x.passenger_avg, ratingCount: x.passenger_n, ...mobile } };
  return x.status === 'ASSIGNED' ? hideRecipient(out) : out;
};

export const planRoutes: FastifyPluginAsync<{ pool: Pool }> = async (app, { pool }) => {
  // the driver's round: every trip in hand and the stops in the order to go
  app.get('/drivers/me/plan', { preHandler: app.authenticate }, async (req) => {
    const rows = await loadDriverTrips(pool, req.auth!.user.id);
    // the stops in the order to go, each with the time until the driver is there (when the driver's position is known)
    const d = await pool.query('SELECT id FROM drivers WHERE user_id = $1', [req.auth!.user.id]);
    const round = d.rows[0] ? await roundEtas(pool, d.rows[0].id as string) : null;
    return { trips: rows.map(driverView), stops: round ? round.stops : buildPlan(rows.map(toPlanTrip)), located: round?.located ?? false, approximate: round?.approximate ?? false };
  });

  // the trip to deal with now (a waiting offer first, else the next stop of the round)
  app.get('/drivers/me/trips/current', { preHandler: app.authenticate }, async (req) => {
    await releaseExpired(pool);
    const rows = await loadDriverTrips(pool, req.auth!.user.id);
    const id = currentTripId(rows.map(toPlanTrip));
    const x = rows.find((r) => r.id === id);
    return { trip: x ? driverView(x) : null };
  });
};
