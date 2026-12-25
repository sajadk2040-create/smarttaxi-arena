import type { FastifyPluginAsync } from 'fastify';
import type { Pool } from 'pg';
import { z } from 'zod';
import { allowedScopeIds } from '../core/authz.js';
import { Fail, sendError } from './dispatch.js';
import { completionRate, parseRange } from './reportRules.js';

const querySchema = z.object({ from: z.string().optional(), to: z.string().optional(), regionId: z.string().uuid().optional() });

/** Trips are counted by the day they were requested (Tehran time); revenue is the final fare of the completed ones. */
export const reportRoutes: FastifyPluginAsync<{ pool: Pool }> = async (app, { pool }) => {
  app.get('/reports/summary', { preHandler: app.authenticate }, async (req, reply) => {
    const q = querySchema.safeParse(req.query);
    if (!q.success) return sendError(reply, new Fail(400, 'invalid_input'));
    const allowed = allowedScopeIds(req.auth!.grants, 'reports.view', 'REGION');
    if (allowed !== 'ALL' && allowed.length === 0) return sendError(reply, new Fail(403, 'forbidden'));
    if (q.data.regionId && allowed !== 'ALL' && !allowed.includes(q.data.regionId)) return sendError(reply, new Fail(403, 'forbidden'));
    const range = parseRange(q.data.from, q.data.to, new Date());
    if (!range) return sendError(reply, new Fail(400, 'invalid_range'));

    const scope = allowed === 'ALL' ? null : allowed;
    const region = q.data.regionId ?? null;
    // $1 from, $2 to, $3 allowed regions (null = all), $4 one region (null = all)
    const params = [range.from, range.to, scope, region];
    const inScope = `($3::uuid[] IS NULL OR t.region_id = ANY($3::uuid[])) AND ($4::uuid IS NULL OR t.region_id = $4::uuid)`;
    const inRange = `t.requested_at >= ($1::date)::timestamp AT TIME ZONE 'Asia/Tehran' AND t.requested_at < (($2::date) + 1)::timestamp AT TIME ZONE 'Asia/Tehran'`;

    const totals = await pool.query(
      `SELECT count(*)::int AS requested,
              (count(*) FILTER (WHERE t.status = 'COMPLETED'))::int AS completed,
              (count(*) FILTER (WHERE t.status = 'CANCELLED'))::int AS cancelled,
              (count(*) FILTER (WHERE t.status = 'COMPLETED' AND t.payment_method = 'ONLINE'))::int AS wallet_trips,
              COALESCE(sum(t.final_fare) FILTER (WHERE t.status = 'COMPLETED'), 0)::bigint AS revenue,
              COALESCE(sum(t.commission_amount) FILTER (WHERE t.status = 'COMPLETED'), 0)::bigint AS commission,
              COALESCE(avg(t.actual_distance_m) FILTER (WHERE t.status = 'COMPLETED'), 0)::float8 AS avg_distance,
              COALESCE(avg(EXTRACT(EPOCH FROM (t.accepted_at - t.requested_at)) / 60) FILTER (WHERE t.accepted_at IS NOT NULL), 0)::float8 AS avg_wait
         FROM trips t WHERE ${inRange} AND ${inScope}`,
      params,
    );
    const daily = await pool.query(
      `SELECT to_char(d, 'YYYY-MM-DD') AS day,
              count(t.id)::int AS requested,
              (count(t.id) FILTER (WHERE t.status = 'COMPLETED'))::int AS completed,
              (count(t.id) FILTER (WHERE t.status = 'CANCELLED'))::int AS cancelled,
              COALESCE(sum(t.final_fare) FILTER (WHERE t.status = 'COMPLETED'), 0)::bigint AS revenue
         FROM generate_series($1::date, $2::date, interval '1 day') d
         LEFT JOIN trips t ON (t.requested_at AT TIME ZONE 'Asia/Tehran')::date = d::date AND ${inScope}
        GROUP BY d ORDER BY d`,
      params,
    );
    const top = await pool.query(
      `SELECT d.id, u.full_name, count(*)::int AS trips, COALESCE(sum(t.final_fare), 0)::bigint AS revenue,
              (SELECT round(avg(stars)::numeric, 2)::float8 FROM trip_ratings WHERE ratee_id = d.user_id AND rater_role = 'PASSENGER') AS rating
         FROM trips t JOIN drivers d ON d.id = t.driver_id JOIN users u ON u.id = d.user_id
        WHERE t.status = 'COMPLETED' AND ${inRange} AND ${inScope}
        GROUP BY d.id, u.full_name, d.user_id
        ORDER BY trips DESC, revenue DESC LIMIT 5`,
      params,
    );

    const x = totals.rows[0] as {
      requested: number; completed: number; cancelled: number; wallet_trips: number;
      revenue: string; commission: string; avg_distance: number; avg_wait: number;
    };
    const revenue = Number(x.revenue);
    return {
      range,
      totals: {
        requested: x.requested,
        completed: x.completed,
        cancelled: x.cancelled,
        completionRate: completionRate(x.completed, x.requested),
        revenue,
        commission: Number(x.commission),
        averageFare: x.completed === 0 ? 0 : Math.round(revenue / x.completed),
        averageDistanceMeters: Math.round(x.avg_distance),
        averageWaitMinutes: Math.round(x.avg_wait * 10) / 10,
        walletTrips: x.wallet_trips,
        cashTrips: x.completed - x.wallet_trips,
      },
      daily: (daily.rows as { day: string; requested: number; completed: number; cancelled: number; revenue: string }[]).map((d) => ({
        date: d.day, requested: d.requested, completed: d.completed, cancelled: d.cancelled, revenue: Number(d.revenue),
      })),
      topDrivers: (top.rows as { id: string; full_name: string; trips: number; revenue: string; rating: number | null }[]).map((d) => ({
        driverId: d.id, fullName: d.full_name, trips: d.trips, revenue: Number(d.revenue), ratingAverage: d.rating,
      })),
    };
  });
};
