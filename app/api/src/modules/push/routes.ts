import type { FastifyPluginAsync } from 'fastify';
import type { Pool } from 'pg';
import { z } from 'zod';
import { Fail, sendError } from '../trips/dispatch.js';
import { pushTest } from './sender.js';
import { ensureVapid } from './vapid.js';
import { isAllowedPushEndpoint, validPushKeys } from './webpush.js';

const MAX_PER_USER = 10; // browsers and devices per account; the oldest go first
const subscribeSchema = z.object({
  endpoint: z.string().url().max(2048),
  keys: z.object({ p256dh: z.string().min(80).max(100), auth: z.string().min(20).max(30) }),
});
const unsubscribeSchema = z.object({ endpoint: z.string().max(2048) });

export const pushRoutes: FastifyPluginAsync<{ pool: Pool }> = async (app, { pool }) => {
  const lastTest = new Map<string, number>(); // one test message per person every 10 seconds
  app.get('/push/key', { preHandler: app.authenticate }, async () => ({ publicKey: (await ensureVapid(pool)).publicKey }));

  app.post('/push/subscribe', { preHandler: app.authenticate }, async (req, reply) => {
    const p = subscribeSchema.safeParse(req.body);
    if (!p.success || !validPushKeys(p.data.keys)) return sendError(reply, new Fail(400, 'invalid_input'));
    if (!isAllowedPushEndpoint(p.data.endpoint)) return sendError(reply, new Fail(400, 'invalid_endpoint'));
    const userId = req.auth!.user.id;
    // the same browser signing in as someone else moves the subscription to that person
    await pool.query(
      `INSERT INTO push_subscriptions (user_id, endpoint, p256dh, auth) VALUES ($1, $2, $3, $4)
       ON CONFLICT (endpoint) DO UPDATE SET user_id = EXCLUDED.user_id, p256dh = EXCLUDED.p256dh, auth = EXCLUDED.auth, created_at = now()`,
      [userId, p.data.endpoint, p.data.keys.p256dh, p.data.keys.auth],
    );
    await pool.query(
      `DELETE FROM push_subscriptions WHERE user_id = $1
         AND id NOT IN (SELECT id FROM push_subscriptions WHERE user_id = $1 ORDER BY created_at DESC LIMIT ${MAX_PER_USER})`,
      [userId],
    );
    return { subscribed: true };
  });

  app.post('/push/unsubscribe', { preHandler: app.authenticate }, async (req, reply) => {
    const p = unsubscribeSchema.safeParse(req.body);
    if (!p.success) return sendError(reply, new Fail(400, 'invalid_input'));
    const r = await pool.query('DELETE FROM push_subscriptions WHERE endpoint = $1 AND user_id = $2', [p.data.endpoint, req.auth!.user.id]);
    return { removed: r.rowCount ?? 0 };
  });

  app.post('/push/test', { preHandler: app.authenticate }, async (req, reply) => {
    const userId = req.auth!.user.id;
    const now = Date.now();
    if (now - (lastTest.get(userId) ?? 0) < 10_000) return sendError(reply, new Fail(429, 'too_many_requests'));
    lastTest.set(userId, now);
    return pushTest(pool, userId);
  });
};
