import { approveAllDocs } from './helpers/docs';
import { describe, it, expect, beforeAll, afterAll } from 'vitest';
import { buildApp } from '../src/app.js';
import { upsertAdmin } from '../src/modules/core/auth.js';
import { createTempDb } from './helpers/tempdb.js';

const url = process.env.DATABASE_URL;
const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));
const rid = () => crypto.randomUUID();

type D = { token: string; id: string; driverId: string };

describe.skipIf(!url)('tracking: service areas, driver location, GPS distance (integration)', () => {
  let tmp: Awaited<ReturnType<typeof createTempDb>>;
  let app: ReturnType<typeof buildApp>;
  let admin = '';
  let seq = 0;
  const users: Record<string, { token: string; id: string }> = {};
  const drivers: Record<string, D> = {};

  const call = (method: 'GET' | 'POST', path: string, token?: string, payload?: object) =>
    app.inject({ method, url: path, payload, headers: token ? { authorization: `Bearer ${token}` } : {} });
  const register = async (key: string) => {
    const r = await call('POST', '/auth/register', undefined, { fullName: `کاربر ${key}`, mobile: `0913000${4000 + seq++}`, password: 'long-password-12' });
    expect(r.statusCode).toBe(201);
    return { token: r.json().token as string, id: r.json().user.id as string };
  };
  const makeDriver = async (key: string, regionId: string): Promise<D> => {
    const u = await register(key);
    const ap = await call('POST', '/drivers/apply', u.token, { licenseNumber: 'LIC12345', licenseExpiresOn: '2035-01-01', regionId });
    expect(ap.statusCode).toBe(201);
    const veh = await call('POST', '/drivers/me/vehicles', u.token, {
      plate: `TK${seq}77`, brand: 'پژو', model: '206', color: 'سفید', cardExpiresOn: '2035-01-01', insuranceExpiresOn: '2035-01-01',
    });
    expect(veh.statusCode).toBe(201);
    await approveAllDocs(app, admin, u.token, ap.json().id);
    expect((await call('POST', `/drivers/${ap.json().id}/approve`, admin, {})).statusCode).toBe(200);
    expect((await call('POST', `/drivers/me/vehicles/${veh.json().id}/activate`, u.token, {})).statusCode).toBe(200);
    expect((await call('POST', '/drivers/me/online', u.token, { online: true })).statusCode).toBe(200);
    return { ...u, driverId: ap.json().id as string };
  };
  const requestTrip = async (key: string) => {
    const r = await call('POST', '/trips', users[key].token, {
      clientRequestId: rid(), tripType: 'ONE_WAY', paymentMethod: 'CASH',
      origin: { title: 'میدان', address: 'شیراز، میدان', lat: 29.65, lng: 52.55 },
      destination: { title: 'فرودگاه', address: 'شیراز، فرودگاه', lat: 29.54, lng: 52.59 },
      estimatedDistanceMeters: 5000, estimatedDurationMinutes: 10,
    });
    expect(r.statusCode).toBe(201);
    return r.json().id as string;
  };
  const toOnTrip = async (tripId: string, d: D) => {
    expect((await call('POST', `/trips/${tripId}/assign`, users.manager.token, { driverId: d.driverId })).statusCode).toBe(200);
    expect((await call('POST', `/trips/${tripId}/accept`, d.token, {})).statusCode).toBe(200);
    expect((await call('POST', `/trips/${tripId}/arrive`, d.token, {})).statusCode).toBe(200);
    expect((await call('POST', `/trips/${tripId}/start`, d.token, {})).statusCode).toBe(200);
  };
  const where = (d: D, lat: number, lng: number, accuracyMeters?: number) => call('POST', '/drivers/me/location', d.token, { lat, lng, ...(accuracyMeters ? { accuracyMeters } : {}) });

  beforeAll(async () => {
    tmp = await createTempDb();
    app = buildApp({ checkDb: async () => true, pool: tmp.pool });
    await app.ready();
    await upsertAdmin(tmp.pool, { fullName: 'مدیر', mobile: '09130000001', password: 'admin-long-password' });
    admin = (await call('POST', '/auth/login', undefined, { mobile: '09130000001', password: 'admin-long-password' })).json().token;
    for (const k of ['rider1', 'rider2', 'manager', 'outsider']) users[k] = await register(k);

    const regionA = (await call('POST', '/regions', admin, { code: 'TRK_A', name: 'منطقه الف', color: '#0e7c72' })).json().id as string;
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
    drivers.near = await makeDriver('near', regionA);
    drivers.far = await makeDriver('far', regionA);
    drivers.nowhere = await makeDriver('nowhere', regionA);
  }, 60000);

  afterAll(async () => {
    await app.close();
    await tmp.drop();
  });

  it('shows the active service areas to any signed-in user', async () => {
    expect((await call('GET', '/service-areas')).statusCode).toBe(401);
    const r = await call('GET', '/service-areas', users.rider1.token);
    expect(r.statusCode).toBe(200);
    expect(r.json().items).toHaveLength(1);
    expect(r.json().items[0]).toMatchObject({ regionName: 'منطقه الف', color: '#0e7c72' });
    expect(['Polygon', 'MultiPolygon']).toContain(r.json().items[0].geometry.type);
  });

  it('only an approved driver reports a location, and the body is checked', async () => {
    expect((await call('POST', '/drivers/me/location', undefined, { lat: 29.6, lng: 52.5 })).statusCode).toBe(401);
    expect((await call('POST', '/drivers/me/location', users.rider1.token, { lat: 29.6, lng: 52.5 })).statusCode).toBe(404);
    expect((await call('POST', '/drivers/me/location', drivers.near.token, { lat: 95, lng: 52.5 })).statusCode).toBe(400);
    expect((await call('POST', '/drivers/me/location', drivers.near.token, { lat: 29.6 })).statusCode).toBe(400);
    const r = await where(drivers.near, 29.65, 52.56);
    expect(r.statusCode).toBe(200);
    expect(r.json()).toMatchObject({ recorded: true, tracked: false });
  });

  let trip1 = '';
  it('candidates are sorted by distance to the origin; a driver without a position comes last', async () => {
    expect((await where(drivers.far, 29.66, 52.6)).statusCode).toBe(200);
    trip1 = await requestTrip('rider1');
    const c = await call('GET', `/trips/${trip1}/candidates`, users.manager.token);
    expect(c.statusCode).toBe(200);
    const items = c.json().items as { driverId: string; distanceToOriginMeters: number | null }[];
    expect(items.map((i) => i.driverId)).toEqual([drivers.near.driverId, drivers.far.driverId, drivers.nowhere.driverId]);
    expect(items[0].distanceToOriginMeters).toBeGreaterThan(900);
    expect(items[0].distanceToOriginMeters).toBeLessThan(1100);
    expect(items[1].distanceToOriginMeters).toBeGreaterThan(items[0].distanceToOriginMeters!);
    expect(items[2].distanceToOriginMeters).toBeNull();
  });

  it('the passenger sees the driver, the vehicle and the live position; strangers see nothing', async () => {
    expect((await call('GET', `/trips/${trip1}/driver`, users.rider1.token)).json()).toEqual({ driver: null, location: null });
    await toOnTrip(trip1, drivers.near);
    const r = await call('GET', `/trips/${trip1}/driver`, users.rider1.token);
    expect(r.statusCode).toBe(200);
    expect(r.json().driver.fullName).toBe('کاربر near');
    expect(r.json().driver.vehicle.color).toBe('سفید');
    expect(r.json().location).toMatchObject({ lat: 29.65, lng: 52.56 });
    expect(r.json().location.ageSeconds).toBeLessThan(60);
    expect((await call('GET', `/trips/${trip1}/driver`, users.manager.token)).statusCode).toBe(200);
    expect((await call('GET', `/trips/${trip1}/driver`, users.rider2.token)).statusCode).toBe(404);
    expect((await call('GET', `/trips/${trip1}/driver`, users.outsider.token)).statusCode).toBe(404);
    expect(JSON.stringify(r.json())).not.toContain('09130');
  });

  it('builds the GPS track with the server filters', async () => {
    const back = () => tmp.pool.query(`UPDATE trip_track_points SET recorded_at = recorded_at - interval '120 seconds' WHERE trip_id = $1`, [trip1]);
    const bad = await where(drivers.near, 29.7, 52.6, 500);
    expect(bad.json()).toMatchObject({ tracked: false, reason: 'inaccurate' });

    const p0 = await where(drivers.near, 29.6, 52.6, 10);
    expect(p0.json()).toMatchObject({ tracked: true, segmentMeters: 0 });
    expect((await where(drivers.near, 29.61, 52.6, 10)).json()).toMatchObject({ tracked: false, reason: 'too_soon' });

    await back();
    expect((await where(drivers.near, 29.61, 52.6, 10)).json()).toMatchObject({ tracked: true });
    await back();
    expect((await where(drivers.near, 29.62, 52.6, 10)).json()).toMatchObject({ tracked: true });
    await back();
    expect((await where(drivers.near, 30.62, 52.6, 10)).json()).toMatchObject({ tracked: false, reason: 'too_fast' });

    const sum = await tmp.pool.query(`SELECT count(*)::int AS n, sum(segment_m) AS m FROM trip_track_points WHERE trip_id = $1`, [trip1]);
    expect(sum.rows[0].n).toBe(3);
    expect(Number(sum.rows[0].m)).toBeGreaterThan(2200);
    expect(Number(sum.rows[0].m)).toBeLessThan(2250);
  });

  it('completing uses the GPS distance, not what the driver says', async () => {
    await tmp.pool.query(`UPDATE trips SET started_at = now() - interval '19 minutes 30 seconds' WHERE id = $1`, [trip1]);
    const r = await call('POST', `/trips/${trip1}/complete`, drivers.near.token, { actualDistanceMeters: 50000 });
    expect(r.statusCode).toBe(200);
    expect(r.json().distanceSource).toBe('GPS');
    expect(r.json().actualDistanceMeters).toBeGreaterThan(2200);
    expect(r.json().actualDistanceMeters).toBeLessThan(2250);
    expect(r.json().finalFare).toBeLessThan(150000);
    const ev = await call('GET', `/trips/${trip1}`, users.rider1.token);
    expect(ev.json().finalFare).toBe(r.json().finalFare);
  });

  it('without a track the driver must report the distance, and the source says so', async () => {
    const trip2 = await requestTrip('rider2');
    await toOnTrip(trip2, drivers.far);
    const none = await call('POST', `/trips/${trip2}/complete`, drivers.far.token, {});
    expect(none.statusCode).toBe(400);
    expect(none.json().error).toBe('distance_required');
    const r = await call('POST', `/trips/${trip2}/complete`, drivers.far.token, { actualDistanceMeters: 7000 });
    expect(r.statusCode).toBe(200);
    expect(r.json().distanceSource).toBe('DRIVER');
    expect(r.json().actualDistanceMeters).toBe(7000);
  });
});
