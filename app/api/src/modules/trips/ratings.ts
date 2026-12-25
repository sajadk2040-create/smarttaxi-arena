import type { FastifyPluginAsync, FastifyRequest } from 'fastify';
import type { Pool } from 'pg';
import { z } from 'zod';
import { audit } from '../core/auth.js';
import { Fail, sendError } from './dispatch.js';
import { ratingWindowOpen } from './ratingRules.js';

const idParam = z.object({ id: z.string().uuid() });
const ratingSchema = z.object({ stars: z.number().int().min(1).max(5), comment: z.string().trim().max(300).optional() });

type TripActors = { status: string; completed_at: Date | null; passenger_id: string; driver_user_id: string | null };

export const ratingRoutes: FastifyPluginAsync<{ pool: Pool }> = async (app, { pool }) => {
  /** Who the signed-in user is on this trip, and who they would be rating. Strangers get a plain 404. */
  async function actors(req: FastifyRequest, tripId: string) {
    const r = await pool.query(
      `SELECT t.status, t.completed_at, t.passenger_id, d.user_id AS driver_user_id
         FROM trips t LEFT JOIN drivers d ON d.id = t.driver_id WHERE t.id = $1`,
      [tripId],
    );
    if (r.rowCount === 0) throw new Fail(404, 'not_found');
    const t = r.rows[0] as TripActors;
    const me = req.auth!.user.id;
    if (me === t.passenger_id) return { t, role: 'PASSENGER' as const, ratee: t.driver_user_id };
    if (me === t.driver_user_id) return { t, role: 'DRIVER' as const, ratee: t.passenger_id as string | null };
    throw new Fail(404, 'not_found');
  }

  app.post('/trips/:id/rating', { preHandler: app.authenticate }, async (req, reply) => {
    const p = idParam.safeParse(req.params);
    const b = ratingSchema.safeParse(req.body);
    if (!p.success || !b.success) return sendError(reply, new Fail(400, 'invalid_input'));
    try {
      const { t, role, ratee } = await actors(req, p.data.id);
      if (t.status !== 'COMPLETED') throw new Fail(409, 'trip_not_completed');
      if (!ratingWindowOpen(t.completed_at ? new Date(t.completed_at) : null, new Date())) throw new Fail(409, 'rating_closed');
      if (!ratee) throw new Fail(404, 'not_found');
      try {
        await pool.query(
          `INSERT INTO trip_ratings (trip_id, rater_role, rater_id, ratee_id, stars, comment) VALUES ($1, $2, $3, $4, $5, $6)`,
          [p.data.id, role, req.auth!.user.id, ratee, b.data.stars, b.data.comment || null],
        );
      } catch (err) {
        if ((err as { code?: string }).code === '23505') throw new Fail(409, 'already_rated');
        throw err;
      }
      await audit(pool, { userId: req.auth!.user.id, action: 'trip.rate', module: 'trips', recordId: p.data.id });
      return reply.code(201).send({ role, stars: b.data.stars, comment: b.data.comment || null });
    } catch (err) {
      return sendError(reply, err);
    }
  });

  app.get('/trips/:id/rating', { preHandler: app.authenticate }, async (req, reply) => {
    const p = idParam.safeParse(req.params);
    if (!p.success) return sendError(reply, new Fail(400, 'invalid_input'));
    try {
      const { t, role } = await actors(req, p.data.id);
      const r = await pool.query('SELECT stars, comment FROM trip_ratings WHERE trip_id = $1 AND rater_role = $2', [p.data.id, role]);
      const open = t.status === 'COMPLETED' && ratingWindowOpen(t.completed_at ? new Date(t.completed_at) : null, new Date());
      return { role, canRate: open && r.rowCount === 0, mine: r.rowCount ? { stars: r.rows[0].stars as number, comment: r.rows[0].comment as string | null } : null };
    } catch (err) {
      return sendError(reply, err);
    }
  });

  // the driver's own numbers: average rating given by passengers, and finished trips
  app.get('/drivers/me/stats', { preHandler: app.authenticate }, async (req, reply) => {
    try {
      const d = await pool.query('SELECT id FROM drivers WHERE user_id = $1', [req.auth!.user.id]);
      if (d.rowCount === 0) throw new Fail(404, 'not_found');
      const rt = await pool.query(
        `SELECT count(*)::int AS n, round(avg(stars)::numeric, 2)::float8 AS avg FROM trip_ratings WHERE ratee_id = $1 AND rater_role = 'PASSENGER'`,
        [req.auth!.user.id],
      );
      const tr = await pool.query(`SELECT count(*)::int AS n FROM trips WHERE driver_id = $1 AND status = 'COMPLETED'`, [d.rows[0].id]);
      return { ratingAverage: rt.rows[0].avg as number | null, ratingCount: rt.rows[0].n as number, tripsCompleted: tr.rows[0].n as number };
    } catch (err) {
      return sendError(reply, err);
    }
  });
};
