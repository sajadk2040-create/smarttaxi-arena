import { describe, it, expect, beforeAll, afterAll } from 'vitest';
import { buildApp } from '../src/app.js';
import { upsertAdmin } from '../src/modules/core/auth.js';
import { createTempDb } from './helpers/tempdb.js';

const url = process.env.DATABASE_URL;
const square = (x1: number, y1: number, x2: number, y2: number) => ({
  type: 'Polygon',
  coordinates: [[[x1, y1], [x2, y1], [x2, y2], [x1, y2], [x1, y1]]],
});
const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));
const rid = () => crypto.randomUUID();

describe.skipIf(!url)('trips: request, read, cancel (integration)', () => {
  let tmp: Awaited<ReturnType<typeof createTempDb>>;
  let app: ReturnType<typeof buildApp>;
  let admin = '';
  let regionA = '';
  const users: Record<string, { token: string; id: string }> = {};

  const call = (method: 'GET' | 'POST', path: string, token?: string, payload?: object) =>
    app.inject({ method, url: path, payload, headers: token ? { authorization: `Bearer ${token}` } : {} });

  const body = (over: object = {}) => ({
    clientRequestId: rid(),
    tripType: 'ONE_WAY',
    paymentMethod: 'CASH',
    origin: { title: 'میدان', address: 'شیراز، میدان', lat: 29.65, lng: 52.55 },
    destination: { title: 'فرودگاه', address: 'شیراز، فرودگاه', lat: 29.54, lng: 52.59 },
    estimatedDistanceMeters: 5000,
    estimatedDurationMinutes: 10,
    ...over,
  });
  const request = (key: string, over: object = {}) => call('POST', '/trips', users[key].token, body(over));

  beforeAll(async () => {
    tmp = await createTempDb();
    app = buildApp({ checkDb: async () => true, pool: tmp.pool });
    await app.ready();
    await upsertAdmin(tmp.pool, { fullName: 'مدیر', mobile: '09130000001', password: 'admin-long-password' });
    admin = (await call('POST', '/auth/login', undefined, { mobile: '09130000001', password: 'admin-long-password' })).json().token;
    for (const [i, k] of ['rider1', 'rider2', 'manager'].entries()) {
      const r = await call('POST', '/auth/register', undefined, { fullName: `کاربر ${k}`, mobile: `0913000030${i}`, password: 'long-password-12' });
      users[k] = { token: r.json().token, id: r.json().user.id };
    }
    regionA = (await call('POST', '/regions', admin, { code: 'TRIP_A', name: 'منطقه الف' })).json().id;
    expect((await call('POST', `/regions/${regionA}/managers`, admin, { userId: users.manager.id })).statusCode).toBe(201);
    const draft = await call('POST', `/regions/${regionA}/boundaries`, admin, { name: 'مرز', geometry: square(52.5, 29.5, 52.7, 29.7) });
    expect((await call('POST', `/boundaries/${draft.json().id}/publish`, admin, {})).statusCode).toBe(200);
    await sleep(30);
  }, 30000);

  afterAll(async () => {
    await app.close();
    await tmp.drop();
  });

  it('validates input and refuses what is not supported yet', async () => {
    expect((await call('POST', '/trips', undefined, body())).statusCode).toBe(401);
    expect((await request('rider1', { clientRequestId: 'x' })).statusCode).toBe(400);
    expect((await request('rider1', { estimatedDistanceMeters: -1 })).statusCode).toBe(400);
    expect((await request('rider1', { tripType: 'ROUND_TRIP' })).json().error).toBe('unsupported_trip_type');
    // ONLINE (wallet) is supported now; this region has no price policy yet, so the policy check answers first (insufficient_balance is covered in finance.integration)
    expect((await request('rider1', { paymentMethod: 'ONLINE' })).json().error).toBe('no_policy');
  });

  it('the service area decides: outside is refused, inside needs a price policy', async () => {
    const outside = await request('rider1', { origin: { title: 'خارج', address: 'جای دیگر', lat: 35.7, lng: 51.4 } });
    expect(outside.statusCode).toBe(422);
    expect(outside.json().error).toBe('origin_outside_service_area');
    expect((await request('rider1')).json().error).toBe('no_policy');

    const pol = await call('POST', `/regions/${regionA}/pricing-policies`, admin, {
      name: 'سیاست', baseFare: 50000, perKm: 12000, perMinute: 3000, minimumFare: 120000, stopFee: 20000, roundingUnit: 1000,
    });
    expect(pol.statusCode).toBe(201);
  });

  let trip1 = '';
  let reqId = '';
  it('creates a trip: region from the origin, price snapshot, first event', async () => {
    reqId = rid();
    const res = await request('rider1', { clientRequestId: reqId, passengerNote: 'کنار در' });
    expect(res.statusCode).toBe(201);
    const t = res.json();
    trip1 = t.id;
    expect(t.status).toBe('REQUESTED');
    expect(t.regionId).toBe(regionA);
    expect(t.code).toMatch(/^TR-\d{8}-\d{6}$/);
    expect(t.estimatedFare).toBe(140000);
    expect((t.fareComponents as { amount: number }[]).reduce((s, c) => s + c.amount, 0)).toBe(140000);
    expect(t.origin.lat).toBeCloseTo(29.65, 5);
    expect(t.origin.lng).toBeCloseTo(52.55, 5);
    expect(t.driverId).toBeNull();
    expect(t.events.map((e: { type: string }) => e.type)).toEqual(['TRIP_REQUESTED']);
  });

  it('a retried request returns the same trip; a second active trip is refused', async () => {
    const again = await request('rider1', { clientRequestId: reqId });
    expect(again.statusCode).toBe(200);
    expect(again.json().id).toBe(trip1);
    expect((await tmp.pool.query('SELECT count(*)::int AS n FROM trips')).rows[0].n).toBe(1);
    expect((await request('rider1')).json().error).toBe('active_trip_exists');
  });

  it('lists my trips only; reading needs ownership or a manager of the region', async () => {
    expect((await call('GET', '/trips/mine', users.rider1.token)).json().items.map((t: { id: string }) => t.id)).toEqual([trip1]);
    expect((await call('GET', '/trips/mine?active=true', users.rider1.token)).json().items.length).toBe(1);
    expect((await call('GET', '/trips/mine', users.rider2.token)).json().items).toEqual([]);

    expect((await call('GET', `/trips/${trip1}`, users.rider1.token)).statusCode).toBe(200);
    expect((await call('GET', `/trips/${trip1}`, users.manager.token)).statusCode).toBe(200);
    expect((await call('GET', `/trips/${trip1}`, users.rider2.token)).statusCode).toBe(404);
    expect((await call('GET', `/trips/${trip1}`)).statusCode).toBe(401);
    expect((await call('GET', `/trips/${rid()}`, users.rider1.token)).statusCode).toBe(404);
  });

  it('the passenger cancels; only once; then may request again', async () => {
    expect((await call('POST', `/trips/${trip1}/cancel`, users.rider2.token, {})).statusCode).toBe(404);
    const c = await call('POST', `/trips/${trip1}/cancel`, users.rider1.token, { reason: 'تغییر برنامه' });
    expect(c.statusCode).toBe(200);
    expect(c.json().status).toBe('CANCELLED');
    expect(c.json().cancelReason).toBe('تغییر برنامه');
    expect(c.json().events.map((e: { type: string }) => e.type)).toEqual(['TRIP_REQUESTED', 'TRIP_CANCELLED']);
    expect((await call('POST', `/trips/${trip1}/cancel`, users.rider1.token, {})).json().error).toBe('cannot_cancel');
    expect((await call('GET', '/trips/mine?active=true', users.rider1.token)).json().items).toEqual([]);
  });

  it('after the driver has arrived only a manager can cancel, and must give a reason', async () => {
    const t2 = (await request('rider1')).json().id as string;
    await tmp.pool.query(`UPDATE trips SET status = 'ARRIVED', arrived_at = now() WHERE id = $1`, [t2]);

    expect((await call('POST', `/trips/${t2}/cancel`, users.rider1.token, {})).json().error).toBe('cannot_cancel');
    expect((await call('POST', `/trips/${t2}/cancel`, users.manager.token, {})).json().error).toBe('reason_required');
    const m = await call('POST', `/trips/${t2}/cancel`, users.manager.token, { reason: 'مشکل خودرو' });
    expect(m.statusCode).toBe(200);
    expect(m.json().status).toBe('CANCELLED');
    expect(m.json().events.at(-1).actorRole).toBe('MANAGER');
  });

  it('the database keeps cancelled trips consistent and audits every action', async () => {
    await expect(tmp.pool.query(`UPDATE trips SET status = 'CANCELLED' WHERE id = $1`, [trip1])).resolves.toBeDefined(); // already cancelled, has cancelled_at
    const t3 = (await request('rider1')).json().id as string;
    await expect(tmp.pool.query(`UPDATE trips SET status = 'CANCELLED' WHERE id = $1`, [t3])).rejects.toThrow(); // no cancelled_at

    const a = await tmp.pool.query(`SELECT action, count(*)::int AS n FROM audit_logs WHERE module = 'trips' GROUP BY action`);
    const n = Object.fromEntries(a.rows.map((r) => [r.action, r.n]));
    expect(n['trip.request']).toBe(3);
    expect(n['trip.cancel']).toBe(2);
  });
});
