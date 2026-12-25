import type { FastifyPluginAsync } from 'fastify';
import type { Pool } from 'pg';
import { etaForTrip } from './etaRules.js';
import { roundEtas } from './eta.js';
import { LOCATION_FRESH_S } from './trackRules.js';
import { driverShown, firstName, isTokenShape, linkOpen, locationShown, makeLimiter } from './trackPublicRules.js';

type Row = {
  id: string;
  driver_id: string | null;
  code: string;
  status: string;
  trip_type: string;
  recipient_name: string | null;
  sender_name: string;
  destination_title: string;
  dest_lat: number;
  dest_lng: number;
  delivery_arrived_at: Date | null;
  delivered_at: Date | null;
  delivery_code: string | null;
  ended_at: Date | null;
  driver_name: string | null;
  plate: string | null;
  brand: string | null;
  model: string | null;
  color: string | null;
  loc_lat: number | null;
  loc_lng: number | null;
  loc_age_s: number | null;
};

export const trackPublicRoutes: FastifyPluginAsync<{ pool: Pool }> = async (app, { pool }) => {
  const allowed = makeLimiter(60, 60_000); // a page that refreshes every 15 seconds stays far below this

  // No login: the secret in the address is the permission. What it shows is only what the recipient of that delivery needs.
  app.get('/public/track/:token', async (req, reply) => {
    reply.header('Cache-Control', 'no-store');
    if (!allowed(req.ip)) return reply.code(429).send({ error: 'too_many_requests', message: 'کمی صبر کنید و دوباره امتحان کنید' });
    const token = (req.params as { token: string }).token;
    const notFound = () => reply.code(404).send({ error: 'not_found', message: 'این پیوند معتبر نیست یا منقضی شده است' });
    if (!isTokenShape(token)) return notFound();

    const r = await pool.query(
      `SELECT t.id, t.driver_id, t.code, t.status, t.trip_type, t.recipient_name, su.full_name AS sender_name, t.destination_title,
              ST_Y(t.destination_point) AS dest_lat, ST_X(t.destination_point) AS dest_lng,
              t.delivery_arrived_at, t.delivered_at, t.delivery_code, COALESCE(t.completed_at, t.cancelled_at) AS ended_at,
              du.full_name AS driver_name, v.plate, v.brand, v.model, v.color,
              ST_Y(dl.location) AS loc_lat, ST_X(dl.location) AS loc_lng, EXTRACT(EPOCH FROM (now() - dl.updated_at))::int AS loc_age_s
         FROM trips t
         JOIN users su ON su.id = t.passenger_id
         LEFT JOIN drivers d ON d.id = t.driver_id
         LEFT JOIN users du ON du.id = d.user_id
         LEFT JOIN vehicles v ON v.id = t.vehicle_id
         LEFT JOIN driver_locations dl ON dl.driver_id = t.driver_id
        WHERE t.recipient_token = $1 AND t.trip_type = 'DELIVERY'`,
      [token],
    );
    if (r.rowCount === 0) return notFound();
    const t = r.rows[0] as Row;
    if (!linkOpen(t.status, t.ended_at, Date.now())) return notFound();

    const showDriver = driverShown(t.status);
    const fresh = t.loc_lat !== null && t.loc_lng !== null && t.loc_age_s !== null && t.loc_age_s <= LOCATION_FRESH_S;
    const driverLocation = locationShown(t.status) && fresh ? { lat: t.loc_lat as number, lng: t.loc_lng as number, ageSeconds: t.loc_age_s as number } : null;
    // when the driver is here, from the moment the trip is taken: the stops of other parcels that come first are counted (only as times, never addresses)
    let eta: ReturnType<typeof etaForTrip> = null;
    let approximate: boolean | null = null;
    if (showDriver && t.driver_id && t.delivered_at === null) {
      const round = await roundEtas(pool, t.driver_id);
      eta = etaForTrip(round.stops, t.id);
      approximate = round.approximate;
    }
    const arrived = t.delivery_arrived_at !== null && t.delivered_at === null;
    return {
      status: t.status,
      senderFirstName: firstName(t.sender_name),
      recipientName: t.recipient_name,
      destination: { title: t.destination_title, lat: t.dest_lat, lng: t.dest_lng },
      driver: showDriver ? { firstName: firstName(t.driver_name ?? ''), vehicle: { brand: t.brand, model: t.model, color: t.color, plate: t.plate } } : null,
      driverLocation,
      etaMinutes: eta ? eta.dropoff.etaMinutes : null,
      etaApproximate: eta && eta.dropoff.etaMinutes !== null ? approximate : null,
      // how many stops the driver makes before reaching this recipient: the sender's pickup and the stops of other parcels, not this drop-off itself
      stopsBefore: eta ? Math.max(0, eta.dropoffAhead.length - 1) : null,
      arrivedAt: t.delivery_arrived_at,
      deliveredAt: t.delivered_at,
      deliveryCode: arrived ? t.delivery_code : null,
      cancelled: t.status === 'CANCELLED',
    };
  });
};
