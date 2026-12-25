import { createECDH, randomBytes } from 'node:crypto';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { pushPending, pushTest } from '../src/modules/push/sender';
import type { PushSender } from '../src/modules/push/webpush';
import { createWorld, type User } from './helpers/world';

const url = process.env.DATABASE_URL;
const browserKeys = () => {
  const e = createECDH('prime256v1');
  e.generateKeys();
  return { p256dh: e.getPublicKey().toString('base64url'), auth: randomBytes(16).toString('base64url') };
};
const fcm = () => `https://fcm.googleapis.com/fcm/send/${randomBytes(8).toString('hex')}`;

describe.skipIf(!url)('web push (integration)', () => {
  let w: Awaited<ReturnType<typeof createWorld>>;
  beforeAll(async () => {
    w = await createWorld();
  }, 60000);
  afterAll(async () => w.close());

  const subscribe = (u: User, endpoint: string, keys = browserKeys()) => w.call('POST', '/push/subscribe', u.token, { endpoint, keys });
  const note = (u: User, title: string, extra = '') => w.pool.query(`INSERT INTO notifications (user_id, kind, title, body ${extra ? ', ' + extra.split('=')[0] : ''}) VALUES ($1, 'TEST', $2, 'متن' ${extra ? ', ' + extra.split('=')[1] : ''})`, [u.id, title]);
  const subs = async (u: User) => (await w.pool.query('SELECT endpoint FROM push_subscriptions WHERE user_id = $1', [u.id])).rows.length as number;
  const recorder = (status = 201) => {
    const calls: { endpoint: string; payload: Record<string, unknown> }[] = [];
    const send: PushSender = async (t, payload) => {
      calls.push({ endpoint: t.endpoint, payload: payload as Record<string, unknown> });
      return { status };
    };
    return { calls, send };
  };

  it('the public key is for signed-in users and stays the same', async () => {
    const u = await w.register('مسافر کلید');
    expect((await w.call('GET', '/push/key')).statusCode).toBe(401);
    const a = (await w.call('GET', '/push/key', u.token)).json().publicKey as string;
    const b = (await w.call('GET', '/push/key', u.token)).json().publicKey as string;
    expect(Buffer.from(a, 'base64url')).toHaveLength(65);
    expect(b).toBe(a);
  });

  it('subscribing checks the endpoint and the keys, and a browser belongs to the last person who signed in on it', async () => {
    const u = await w.register('مسافر یک');
    const v = await w.register('مسافر دو');
    const endpoint = fcm();
    expect((await subscribe(u, endpoint)).statusCode).toBe(200);
    expect((await w.call('POST', '/push/subscribe', undefined, { endpoint, keys: browserKeys() })).statusCode).toBe(401);
    expect((await subscribe(u, 'https://evil.example.com/x')).statusCode).toBe(400);
    expect((await subscribe(u, 'http://fcm.googleapis.com/x')).statusCode).toBe(400);
    expect((await subscribe(u, fcm(), { p256dh: 'short', auth: 'short' })).statusCode).toBe(400);
    expect(await subs(u)).toBe(1);

    expect((await subscribe(v, endpoint)).statusCode).toBe(200); // same browser, new person
    expect(await subs(u)).toBe(0);
    expect(await subs(v)).toBe(1);

    expect((await w.call('POST', '/push/unsubscribe', u.token, { endpoint })).json()).toEqual({ removed: 0 }); // not hers
    expect((await w.call('POST', '/push/unsubscribe', v.token, { endpoint })).json()).toEqual({ removed: 1 });
  });

  it('keeps at most 10 browsers per person', async () => {
    const u = await w.register('مسافر چنددستگاه');
    for (let i = 0; i < 12; i++) await subscribe(u, fcm());
    expect(await subs(u)).toBe(10);
  });

  it('pushes a new notification once, with its text, to the person it is for', async () => {
    const u = await w.register('مسافر اعلان');
    const other = await w.register('مسافر دیگر');
    const endpoint = fcm();
    await subscribe(u, endpoint);
    await note(u, 'سفر شما پذیرفته شد');
    await note(other, 'برای کس دیگر'); // no subscription: left alone
    const r = recorder();
    expect(await pushPending(w.pool, r.send)).toEqual({ sent: 1, removed: 0 });
    expect(r.calls).toHaveLength(1);
    expect(r.calls[0].endpoint).toBe(endpoint);
    expect(r.calls[0].payload.title).toBe('سفر شما پذیرفته شد');
    expect(r.calls[0].payload.body).toBe('متن');
    expect(r.calls[0].payload.kind).toBe('TEST'); // the app opens the screen this kind is about
    expect(await pushPending(w.pool, r.send)).toEqual({ sent: 0, removed: 0 }); // not twice
    expect(r.calls).toHaveLength(1);
  });

  it('does not push what is old or already read', async () => {
    const u = await w.register('مسافر قدیمی');
    await subscribe(u, fcm());
    await note(u, 'قدیمی', `created_at=now() - interval '1 hour'`);
    await note(u, 'خوانده', `read_at=now()`);
    const r = recorder();
    expect(await pushPending(w.pool, r.send)).toEqual({ sent: 0, removed: 0 });
    expect(r.calls).toHaveLength(0);
  });

  it('drops a subscription the push service says is gone, and does not retry a failed push', async () => {
    const gone = await w.register('مسافر ازدست‌رفته');
    await subscribe(gone, fcm());
    await note(gone, 'یک');
    expect(await pushPending(w.pool, recorder(410).send)).toEqual({ sent: 0, removed: 1 });
    expect(await subs(gone)).toBe(0);

    const flaky = await w.register('مسافر ناپایدار');
    await subscribe(flaky, fcm());
    await note(flaky, 'دو');
    expect(await pushPending(w.pool, recorder(500).send)).toEqual({ sent: 0, removed: 0 });
    expect(await subs(flaky)).toBe(1); // a server error is not "gone"
    const again = recorder();
    expect(await pushPending(w.pool, again.send)).toEqual({ sent: 0, removed: 0 });
    expect(again.calls).toHaveLength(0);
  });

  it('a test message says how many of my devices were reached, and drops the ones that are gone', async () => {
    const u = await w.register('مسافر آزمایش');
    expect(await pushTest(w.pool, u.id, recorder().send)).toEqual({ devices: 0, sent: 0, failed: 0 });
    await subscribe(u, fcm());
    await subscribe(u, fcm());
    const r = recorder();
    expect(await pushTest(w.pool, u.id, r.send)).toEqual({ devices: 2, sent: 2, failed: 0 });
    expect(r.calls[0].payload.title).toBe('آزمایش اعلان');
    expect(await pushTest(w.pool, u.id, recorder(410).send)).toEqual({ devices: 2, sent: 0, failed: 2 });
    expect(await subs(u)).toBe(0);
  });

  it('the test route is for signed-in users and allows one every 10 seconds', async () => {
    const u = await w.register('مسافر تکرار');
    expect((await w.call('POST', '/push/test')).statusCode).toBe(401);
    expect((await w.call('POST', '/push/test', u.token, {})).json()).toEqual({ devices: 0, sent: 0, failed: 0 }); // no device: nothing is sent
    expect((await w.call('POST', '/push/test', u.token, {})).statusCode).toBe(429);
  });
});
