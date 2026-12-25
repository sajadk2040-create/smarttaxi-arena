import type { Pool } from 'pg';
import { ensureVapid, pushSubject } from './vapid.js';
import { makeSender, type PushSender } from './webpush.js';

type Claimed = { id: string; user_id: string; kind: string; title: string; body: string | null; trip_id: string | null };
type Sub = { id: string; user_id: string; endpoint: string; p256dh: string; auth: string };

/**
 * Pushes the notifications of the last 10 minutes that nobody has read and that have not been pushed yet, to every browser
 * their user has subscribed. Each notification is claimed (push_sent_at) before it is sent, so it goes out at most once: a push
 * that fails is not retried (the inbox still has it). A subscription the push service says is gone (404/410) is deleted.
 * Notifications of users without a subscription are left alone. A notification folded into by a later event (s032) is not pushed again.
 */
export async function pushPending(pool: Pool, sender?: PushSender): Promise<{ sent: number; removed: number }> {
  const claimed = await pool.query(
    `UPDATE notifications SET push_sent_at = now()
      WHERE id IN (SELECT n.id FROM notifications n
                    WHERE n.push_sent_at IS NULL AND n.read_at IS NULL AND n.created_at > now() - interval '10 minutes'
                      AND EXISTS (SELECT 1 FROM push_subscriptions s WHERE s.user_id = n.user_id)
                    ORDER BY n.created_at LIMIT 50 FOR UPDATE SKIP LOCKED)
      RETURNING id, user_id, kind, title, body, trip_id`,
  );
  if (claimed.rowCount === 0) return { sent: 0, removed: 0 };
  const notes = claimed.rows as Claimed[];

  const subs = (await pool.query('SELECT id, user_id, endpoint, p256dh, auth FROM push_subscriptions WHERE user_id = ANY($1)', [[...new Set(notes.map((n) => n.user_id))]])).rows as Sub[];
  const send = sender ?? makeSender(await ensureVapid(pool), pushSubject());

  const jobs = notes.flatMap((n) =>
    subs
      .filter((s) => s.user_id === n.user_id)
      .map((s) => ({ sub: s, payload: { id: n.id, kind: n.kind, title: n.title.slice(0, 200), body: (n.body ?? '').slice(0, 300), tripId: n.trip_id } })),
  );
  let sent = 0;
  const gone = new Set<string>();
  for (let i = 0; i < jobs.length; i += 10) {
    const results = await Promise.all(jobs.slice(i, i + 10).map(async (j) => ({ sub: j.sub, res: await send(j.sub, j.payload) })));
    for (const { sub, res } of results) {
      if (res.status >= 200 && res.status < 300) sent++;
      else if (res.status === 404 || res.status === 410) gone.add(sub.id);
    }
  }
  if (gone.size > 0) await pool.query('DELETE FROM push_subscriptions WHERE id = ANY($1)', [[...gone]]);
  return { sent, removed: gone.size };
}

/**
 * A test message to every browser of one person, so they can see whether notifications reach each device.
 * Says how many were reached; a subscription the push service reports gone (404/410) is deleted.
 */
export async function pushTest(pool: Pool, userId: string, sender?: PushSender): Promise<{ devices: number; sent: number; failed: number }> {
  const subs = (await pool.query('SELECT id, user_id, endpoint, p256dh, auth FROM push_subscriptions WHERE user_id = $1', [userId])).rows as Sub[];
  if (subs.length === 0) return { devices: 0, sent: 0, failed: 0 };
  const send = sender ?? makeSender(await ensureVapid(pool), pushSubject());
  const payload = { id: `test-${Date.now()}`, kind: 'SYSTEM', title: 'آزمایش اعلان', body: 'اگر این را می‌بینید، اعلان این دستگاه درست کار می‌کند.', tripId: null };
  const results = await Promise.all(subs.map(async (s) => ({ s, status: (await send(s, payload)).status })));
  const gone = results.filter((r) => r.status === 404 || r.status === 410).map((r) => r.s.id);
  if (gone.length > 0) await pool.query('DELETE FROM push_subscriptions WHERE id = ANY($1)', [gone]);
  const sent = results.filter((r) => r.status >= 200 && r.status < 300).length;
  return { devices: subs.length, sent, failed: subs.length - sent };
}
