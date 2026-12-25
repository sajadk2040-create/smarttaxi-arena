import { approveAllDocs } from './helpers/docs';
import { describe, it, expect, beforeAll, afterAll } from 'vitest';
import { buildApp } from '../src/app.js';
import { upsertAdmin } from '../src/modules/core/auth.js';
import { createTempDb } from './helpers/tempdb.js';

const url = process.env.DATABASE_URL;
const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));
const rid = () => crypto.randomUUID();

describe.skipIf(!url)('trip progress: arrive, start, complete (integration)', () => {
  let tmp: Awaited<ReturnType<typeof createTempDb>>;
  let app: ReturnType<typeof buildApp>;
  let admin = '';
  let seq = 0;
  const users: Record<string, { token: string; id: string }> = {};
  let driver = { token: '', driverId: '' };
  let other = { token: '' };
  let trip = '';

  const call = (method: 'GET' | 'POST', path: string, token?: string, payload?: object) =>
    app.inject({ method, url: path, payload, headers: token ? { authorization: `Bearer ${token}` } : {} });
  const register = async (key: string) => {
    const r = await call('POST', '/auth/register', undefined, { fullName: `کاربر ${key}`, mobile: `0913000${3000 + seq++}`, password: 'long-password-12' });
    expect(r.statusCode).toBe(201);
    return { token: r.json().token as string, id: r.json().user.id as string };
  };
  const makeDriver = async (key: string, regionId: string) => {
    const u = await register(key);
    const ap = await call('POST', '/drivers/apply', u.token, { licenseNumber: 'LIC12345', licenseExpiresOn: '2035-01-01', regionId });
    expect(ap.statusCode).toBe(201);
    const veh = await call('POST', '/drivers/me/vehicles', u.token, {
      plate: `PR${seq}77`, brand: 'پژو', model: '206', cardExpiresOn: '2035-01-01', insuranceExpiresOn: '2035-01-01',
    });
    expect(veh.statusCode).toBe(201);
    await approveAllDocs(app, admin, u.token, ap.json().id);
    expect((await call('POST', `/drivers/${ap.json().id}/approve`, admin, {})).statusCode).toBe(200);
    expect((await call('POST', `/drivers/me/vehicles/${veh.json().id}/activate`, u.token, {})).statusCode).toBe(200);
    expect((await call('POST', '/drivers/me/online', u.token, { online: true })).statusCode).toBe(200);
    return { token: u.token, driverId: ap.json().id as string };
  };
  const eventTypes = async () => ((await call('GET', `/trips/${trip}`, users.rider.token)).json().events as { type: string }[]).map((e) => e.type);

  beforeAll(async () => {
    tmp = await createTempDb();
    app = buildApp({ checkDb: async () => true, pool: tmp.pool });
    await app.ready();
    await upsertAdmin(tmp.pool, { fullName: 'مدیر', mobile: '09130000001', password: 'admin-long-password' });
    admin = (await call('POST', '/auth/login', undefined, { mobile: '09130000001', password: 'admin-long-password' })).json().token;
    for (const k of ['rider', 'manager']) users[k] = await register(k);

    const regionA = (await call('POST', '/regions', admin, { code: 'PRG_A', name: 'منطقه الف' })).json().id as string;
    expect((await call('POST', `/regions/${regionA}/managers`, admin, { userId: users.manager.id })).statusCode).toBe(201);
    const bd = await call('POST', `/regions/${regionA}/boundaries`, admin, {
      name: 'مرز',
      geometry: { type: 'Polygon', coordinates: [[[52.5, 29.5], [52.7, 29.5], [52.7, 29.7], [52.5, 29.7], [52.5, 29.5]]] },
    });
    expect((await call('POST', `/boundaries/${bd.json().id}/publish`, admin, {})).statusCode).toBe(200);
    expect(
      (await call('POST', `/regions/${regionA}/pricing-policies`, admin, {
        name: 'سیاست', baseFare: 50000, perKm: 12000, perMinute: 3000, minimumFare: 120000, stopFee: 20000, roundingUnit: 1000,
      })).statusCode,
    ).toBe(201);
    await sleep(30);

    driver = await makeDriver('drv', regionA);
    other = await makeDriver('other', regionA);

    const t = await call('POST', '/trips', users.rider.token, {
      clientRequestId: rid(), tripType: 'ONE_WAY', paymentMethod: 'CASH',
      origin: { title: 'میدان', address: 'شیراز، میدان', lat: 29.65, lng: 52.55 },
      destination: { title: 'فرودگاه', address: 'شیراز، فرودگاه', lat: 29.54, lng: 52.59 },
      estimatedDistanceMeters: 5000, estimatedDurationMinutes: 10,
    });
    expect(t.statusCode).toBe(201);
    trip = t.json().id;
    expect((await call('POST', `/trips/${trip}/assign`, users.manager.token, { driverId: driver.driverId })).statusCode).toBe(200);
    expect((await call('POST', `/trips/${trip}/accept`, driver.token, {})).statusCode).toBe(200);
  }, 60000);

  afterAll(async () => {
    await app.close();
    await tmp.drop();
  });

  it('only the trip\'s own driver moves it, and only in order', async () => {
    expect((await call('POST', `/trips/${trip}/arrive`, other.token, {})).statusCode).toBe(404);
    expect((await call('POST', `/trips/${trip}/arrive`, users.rider.token, {})).statusCode).toBe(404);
    expect((await call('POST', `/trips/${trip}/arrive`)).statusCode).toBe(401);
    expect((await call('POST', `/trips/${trip}/start`, driver.token, {})).json().error).toBe('cannot_progress');
    expect((await call('POST', `/trips/${trip}/complete`, driver.token, { actualDistanceMeters: 1000 })).json().error).toBe('cannot_progress');

    const a = await call('POST', `/trips/${trip}/arrive`, driver.token, {});
    expect(a.statusCode).toBe(200);
    expect(a.json().status).toBe('ARRIVED');
    expect(a.json().arrivedAt).not.toBeNull();
    expect((await call('POST', `/trips/${trip}/arrive`, driver.token, {})).json().error).toBe('cannot_progress');

    const s = await call('POST', `/trips/${trip}/start`, driver.token, {});
    expect(s.statusCode).toBe(200);
    expect(s.json().status).toBe('ON_TRIP');
    expect(s.json().startedAt).not.toBeNull();
  });

  it('completion needs a valid distance', async () => {
    expect((await call('POST', `/trips/${trip}/complete`, driver.token, {})).statusCode).toBe(400);
    expect((await call('POST', `/trips/${trip}/complete`, driver.token, { actualDistanceMeters: -5 })).statusCode).toBe(400);
    expect((await call('POST', `/trips/${trip}/complete`, driver.token, { actualDistanceMeters: 'far' })).statusCode).toBe(400);
  });

  it('completes with the real distance and a final fare from the snapshotted policy', async () => {
    // started 19.5 minutes ago -> 20 minutes; 10 km: 50000 + 120000 + 60000
    await tmp.pool.query(`UPDATE trips SET started_at = now() - interval '19 minutes 30 seconds' WHERE id = $1`, [trip]);
    const r = await call('POST', `/trips/${trip}/complete`, driver.token, { actualDistanceMeters: 10000 });
    expect(r.statusCode).toBe(200);
    const t = r.json();
    expect(t.status).toBe('COMPLETED');
    expect(t.actualDistanceMeters).toBe(10000);
    expect(t.actualDurationMinutes).toBe(20);
    expect(t.finalFare).toBe(230000);
    expect((t.finalFareComponents as { amount: number }[]).reduce((s, c) => s + c.amount, 0)).toBe(230000);
    expect(t.estimatedFare).toBe(140000);
    expect(t.completedAt).not.toBeNull();
    expect((await call('POST', `/trips/${trip}/complete`, driver.token, { actualDistanceMeters: 10000 })).json().error).toBe('cannot_progress');
  });

  it('the passenger and the manager see the final fare and the full history', async () => {
    const mine = await call('GET', `/trips/${trip}`, users.rider.token);
    expect(mine.json().finalFare).toBe(230000);
    expect(mine.json().actualDistanceMeters).toBe(10000);
    expect((await call('GET', `/trips/${trip}`, users.manager.token)).json().finalFare).toBe(230000);
    expect(await eventTypes()).toEqual(['TRIP_REQUESTED', 'TRIP_ASSIGNED', 'TRIP_ACCEPTED', 'TRIP_ARRIVED', 'TRIP_STARTED', 'TRIP_COMPLETED']);
  });

  it('the driver and the passenger are free again; the database keeps completed trips complete', async () => {
    expect((await call('GET', '/drivers/me/trips/current', driver.token)).json().trip).toBeNull();
    expect((await call('GET', '/drivers/me/availability', driver.token)).json().hasActiveTrip).toBe(false);
    expect((await call('GET', '/trips/mine?active=true', users.rider.token)).json().items).toEqual([]);
    await expect(tmp.pool.query(`UPDATE trips SET final_fare = NULL WHERE id = $1`, [trip])).rejects.toThrow();
  });
});
