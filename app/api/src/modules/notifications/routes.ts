import type { FastifyPluginAsync } from 'fastify';
import type { Pool } from 'pg';
import { z } from 'zod';
import { Fail, sendError } from '../trips/dispatch.js';

const listQuery = z.object({ limit: z.coerce.number().int().min(1).max(100).default(30), unread: z.enum(['1']).optional() });
const idParam = z.object({ id: z.string().uuid() });

type Row = { id: string; kind: string; title: string; body: string | null; trip_id: string | null; created_at: Date; read_at: Date | null; repeat_count: number };
const out = (n: Row) => ({ id: n.id, kind: n.kind, title: n.title, body: n.body, tripId: n.trip_id, createdAt: n.created_at, readAt: n.read_at, repeatCount: n.repeat_count });

/** The signed-in user's own inbox. Nobody can read or touch another user's notifications (they get 404). */
export const notificationRoutes: FastifyPluginAsync<{ pool: Pool }> = async (app, { pool }) => {
  app.get('/notifications', { preHandler: app.authenticate }, async (req, reply) => {
    const q = listQuery.safeParse(req.query);
    if (!q.success) return sendError(reply, new Fail(400, 'invalid_input'));
    const userId = req.auth!.user.id;
    const items = await pool.query(
      `SELECT id, kind, title, body, trip_id, created_at, read_at, repeat_count FROM notifications
        WHERE user_id = $1 ${q.data.unread ? 'AND read_at IS NULL' : ''}
        ORDER BY created_at DESC, id LIMIT $2`,
      [userId, q.data.limit],
    );
    const unread = await pool.query('SELECT count(*)::int AS n FROM notifications WHERE user_id = $1 AND read_at IS NULL', [userId]);
    return { items: (items.rows as Row[]).map(out), unread: unread.rows[0].n as number };
  });

  app.post('/notifications/read-all', { preHandler: app.authenticate }, async (req) => {
    const r = await pool.query('UPDATE notifications SET read_at = now() WHERE user_id = $1 AND read_at IS NULL', [req.auth!.user.id]);
    return { updated: r.rowCount ?? 0 };
  });

  app.post('/notifications/:id/read', { preHandler: app.authenticate }, async (req, reply) => {
    const p = idParam.safeParse(req.params);
    if (!p.success) return sendError(reply, new Fail(400, 'invalid_input'));
    const r = await pool.query(
      `UPDATE notifications SET read_at = COALESCE(read_at, now()) WHERE id = $1 AND user_id = $2
       RETURNING id, kind, title, body, trip_id, created_at, read_at, repeat_count`,
      [p.data.id, req.auth!.user.id],
    );
    if (r.rowCount === 0) return sendError(reply, new Fail(404, 'not_found'));
    return out(r.rows[0] as Row);
  });
};
