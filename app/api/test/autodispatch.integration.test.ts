import { approveAllDocs } from './helpers/docs';
import { describe, it, expect, beforeAll, afterAll } from 'vitest';
import { buildApp } from '../src/app.js';
import { upsertAdmin } from '../src/modules/core/auth.js';
import { runAutoDispatch } from '../src/modules/trips/autoDispatch.js';
import { createTempDb } from './helpers/tempdb.js';

const url = process.env.DATABASE_URL;
const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));
const rid = () => crypto.randomUUID();

type D = { token: string; id: string; driverId: string };

describe.skipIf(!url)('automatic dispatch: offers in waves, the first driver to take it gets it (integration)', () => {
  let tmp: Awaited<ReturnType<typeof createTempDb>>;
  let app: ReturnType<typeof buildApp>;
  let admin = '';
  let regionA = '';
  let seq = 0;
  const users: Record<string, { token: string; id: string }> = {};
  const drivers: Record<string, D> = {};

  const call = (method: 'GET' | 'POST' | 'PUT', path: string, token?: string, payload?: object) =>
    app.inject({ method, url: path, payload, headers: token ? { authorization: `Bearer ${token}` } : {} });
  const register = async (key: string) => {
    const r = await call('POST', '/auth/register', undefined, { fullName: `کاربر ${key}`, mobile: `0913000${6000 + seq++}`, password: 'long-password-12' });
    expect(r.statusCode).toBe(201);
    return { token: r.json().token as string, id: r.json().user.id as string };
  };
  const makeDriver = async (key: string): Promise<D> => {
    const u = await register(key);
    const ap = await call('POST', '/drivers/apply', u.token, { licenseNumber: 'LIC12345', licenseExpiresOn: '2035-01-01', regionId: regionA });
    expect(ap.statusCode).toBe(201);
    const veh = await call('POST', '/drivers/me/vehicles', u.token, {
      plate: `AD${seq}77`, brand: 'پژو', model: '206', cardExpiresOn: '2035-01-01', insuranceExpiresOn: '2035-01-01',
    });
    expect(veh.statusCode).toBe(201);
    await approveAllDocs(app, admin, u.token, ap.json().id);
    expect((await call('POST', `/drivers/${ap.json().id}/approve`, admin, {})).statusCode).toBe(200);
    expect((await call('POST', `/drivers/me/vehicles/${veh.json().id}/activate`, u.token, {})).statusCode).toBe(200);
    expect((await call('POST', '/drivers/me/online', u.token, { online: true })).statusCode).toBe(200);
    return { ...u, driverId: ap.json().id as string };
  };
  const where = (d: D, lat: number, lng: number) => call('POST', '/drivers/me/location', d.token, { lat, lng, accuracyMeters: 10 });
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
  const offersOf = async (d: D) => (await call('GET', '/drivers/me/offers', d.token)).json().items as { trip: { id: string }; distanceToOriginMeters: number | null }[];
  const claim = (d: D, id: string) => call('POST', `/trips/${id}/claim`, d.token, {});
  const notesOf = async (token: string, kind: string) =>
    ((await call('GET', '/notifications', token)).json().items as { kind: string; title: string }[]).filter((n) => n.kind === kind);
  // moves the clock of a trip's offers: the window opened `elapsed` seconds ago and lasts 120 seconds
  const at = (id: string, elapsed: number) =>
    tmp.pool.query(`UPDATE trips SET offers_started_at = now() - make_interval(secs => $2::double precision), offers_ends_at = now() - make_interval(secs => $2::double precision) + interval '120 seconds' WHERE id = $1`, [id, elapsed]);
  const tripOf = async (id: string) => (await call('GET', `/trips/${id}`, users.manager.token)).json();
  const eventTypes = async (id: string) => ((await tripOf(id)).events as { type: string }[]).map((e) => e.type);

  beforeAll(async () => {
    process.env.DISPATCH_TICK_MS = '0';
    tmp = await createTempDb();
    app = buildApp({ checkDb: async () => true, pool: tmp.pool });
    await app.ready();
    await upsertAdmin(tmp.pool, { fullName: 'مدیر', mobile: '09130000001', password: 'admin-long-password' });
    admin = (await call('POST', '/auth/login', undefined, { mobile: '09130000001', password: 'admin-long-password' })).json().token;
    for (const k of ['rider1', 'rider2', 'manager', 'outsider']) users[k] = await register(k);

    regionA = (await call('POST', '/regions', admin, { code: 'AUT_A', name: 'منطقه الف' })).json().id as string;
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
    drivers.near = await makeDriver('near');
    drivers.far = await makeDriver('far');
    drivers.nowhere = await makeDriver('nowhere');
    expect((await where(drivers.near, 29.65, 52.56)).statusCode).toBe(200);
    expect((await where(drivers.far, 29.66, 52.6)).statusCode).toBe(200);
  }, 60000);

  afterAll(async () => {
    await app.close();
    await tmp.drop();
  });

  it('managers see and change the settings of their own regions only', async () => {
    expect((await call('GET', '/dispatch/settings')).statusCode).toBe(401);
    expect((await call('GET', '/dispatch/settings', users.rider1.token)).statusCode).toBe(403);
    const g = await call('GET', '/dispatch/settings', users.manager.token);
    expect(g.statusCode).toBe(200);
    expect(g.json().regions).toEqual([
      { id: regionA, name: 'منطقه الف', mode: 'MANUAL', offerWindowSeconds: 120, offerWaveSeconds: 20, offerWaveSizes: [3, 5, 8, 12], maxBatchTrips: 1, autoBatch: false, autoBatchApproval: true },
    ]);
    const put = (payload: object, token = users.manager.token) => call('PUT', `/dispatch/settings/${regionA}`, token, payload);
    expect((await put({ mode: 'AUTO' }, users.outsider.token)).statusCode).toBe(404);
    expect((await put({ mode: 'SOMETIMES' })).statusCode).toBe(400);
    expect((await put({})).statusCode).toBe(400);
    expect((await put({ offerWindowSeconds: 10 })).statusCode).toBe(400); // under 30 seconds
    expect((await put({ offerWaveSizes: [5, 3] })).statusCode).toBe(400); // a wave never shrinks
    expect((await put({ offerWaveSizes: [] })).statusCode).toBe(400);
    expect((await put({ offerWaveSeconds: 200 })).statusCode).toBe(400); // longer than the window
    const r = await put({ mode: 'AUTO', offerWaveSizes: [1, 2, 3] });
    expect(r.statusCode).toBe(200);
    expect(r.json()).toMatchObject({ mode: 'AUTO', offerWaveSizes: [1, 2, 3], offerWindowSeconds: 120, offerWaveSeconds: 20 });
  });

  let trip1 = '';
  it('the first wave offers the trip to the nearest driver only, and assigns nobody', async () => {
    trip1 = await requestTrip('rider1');
    expect(await runAutoDispatch(tmp.pool)).toBe(1);
    const t = await tripOf(trip1);
    expect(t.status).toBe('REQUESTED'); // offering is not assigning
    expect(t.driverId).toBeNull();
    expect(await eventTypes(trip1)).toEqual(['TRIP_REQUESTED', 'TRIP_OFFERED']);
    const mine = await offersOf(drivers.near);
    expect(mine.map((x) => x.trip.id)).toEqual([trip1]);
    expect(mine[0].distanceToOriginMeters).toBeGreaterThan(900);
    expect(mine[0].distanceToOriginMeters).toBeLessThan(1100);
    expect(await offersOf(drivers.far)).toHaveLength(0);
    expect(await notesOf(drivers.near.token, 'OFFER')).toHaveLength(1);
    expect(await runAutoDispatch(tmp.pool)).toBe(0); // the same wave is not offered twice
  });

  it('every wave widens the circle; drivers without a fresh position are skipped until they show up', async () => {
    await at(trip1, 21); // wave 2: the two nearest
    expect(await runAutoDispatch(tmp.pool)).toBe(1);
    expect(await offersOf(drivers.far)).toHaveLength(1);
    expect(await offersOf(drivers.nowhere)).toHaveLength(0);
    await at(trip1, 41); // wave 3: the three nearest, but one has no position
    expect(await runAutoDispatch(tmp.pool)).toBe(0);
    expect((await where(drivers.nowhere, 29.7, 52.7)).statusCode).toBe(200);
    expect(await runAutoDispatch(tmp.pool)).toBe(1);
    expect(await offersOf(drivers.nowhere)).toHaveLength(1);
  });

  it('two drivers taking it at the same moment: one gets it, the other is told it is gone', async () => {
    const [a, b] = await Promise.all([claim(drivers.near, trip1), claim(drivers.far, trip1)]);
    expect([a.statusCode, b.statusCode].sort()).toEqual([200, 409]);
    const [winner, loser] = a.statusCode === 200 ? [drivers.near, drivers.far] : [drivers.far, drivers.near];
    expect((a.statusCode === 200 ? b : a).json().error).toBe('trip_taken');
    const t = await tripOf(trip1);
    expect(t.status).toBe('ACCEPTED');
    expect(t.driverId).toBe(winner.driverId);
    expect(await eventTypes(trip1)).toEqual(['TRIP_REQUESTED', 'TRIP_OFFERED', 'TRIP_OFFERED', 'TRIP_OFFERED', 'TRIP_ACCEPTED']);
    for (const d of [winner, loser, drivers.nowhere]) expect(await offersOf(d)).toHaveLength(0);
    expect(await notesOf(loser.token, 'OFFER_WITHDRAWN')).toHaveLength(1);
    expect(await notesOf(drivers.nowhere.token, 'OFFER_WITHDRAWN')).toHaveLength(1);
    expect(await notesOf(winner.token, 'OFFER_WITHDRAWN')).toHaveLength(0);
    expect(await notesOf(users.rider1.token, 'TRIP_ACCEPTED')).toHaveLength(1);
    expect((await claim(drivers.nowhere, trip1)).json().error).toBe('trip_taken');
    expect((await claim(users.outsider as unknown as D, trip1)).statusCode).toBe(404); // not a driver
    expect((await call('POST', `/trips/${trip1}/cancel`, users.rider1.token, {})).statusCode).toBe(200); // frees the winner
  });

  let trip2 = '';
  it('a driver can decline; when the window runs out the trip waits for a manager, who can offer it again', async () => {
    trip2 = await requestTrip('rider2');
    expect(await runAutoDispatch(tmp.pool)).toBe(1);
    expect(await offersOf(drivers.near)).toHaveLength(1);
    expect((await call('POST', `/trips/${trip2}/decline`, drivers.near.token, {})).statusCode).toBe(200);
    expect(await offersOf(drivers.near)).toHaveLength(0);
    expect((await call('POST', `/trips/${trip2}/decline`, drivers.near.token, {})).statusCode).toBe(404); // already done
    await at(trip2, 21);
    expect(await runAutoDispatch(tmp.pool)).toBe(1); // the one who declined still counts toward the wave: the next nearest gets it
    expect(await offersOf(drivers.far)).toHaveLength(1);

    await at(trip2, 125); // the window is over
    expect(await runAutoDispatch(tmp.pool)).toBe(0);
    const queue = (await call('GET', '/trips', users.manager.token)).json().items as { id: string; activeOffers: number; offersClosed: boolean }[];
    expect(queue.find((x) => x.id === trip2)).toMatchObject({ activeOffers: 0, offersClosed: true });
    expect(await eventTypes(trip2)).toContain('OFFER_EXPIRED');
    expect(await offersOf(drivers.far)).toHaveLength(0);
    expect((await claim(drivers.far, trip2)).json().error).toBe('offer_expired');
    expect(await runAutoDispatch(tmp.pool)).toBe(0); // it does not start over by itself

    expect((await call('POST', `/trips/${trip2}/redispatch`, users.outsider.token, {})).statusCode).toBe(404);
    expect((await call('POST', `/trips/${trip2}/redispatch`, users.manager.token, {})).statusCode).toBe(200);
    expect(await runAutoDispatch(tmp.pool)).toBe(1);
    expect(await offersOf(drivers.near)).toHaveLength(1); // from the start, wave 1 again
  });

  it('a manager who assigns it by hand takes it back from the others; manual regions are left alone', async () => {
    const a = await call('POST', `/trips/${trip2}/assign`, users.manager.token, { driverId: drivers.far.driverId });
    expect(a.statusCode).toBe(200);
    expect(await offersOf(drivers.near)).toHaveLength(0);
    expect((await claim(drivers.near, trip2)).json().error).toBe('trip_taken');
    expect((await call('POST', `/trips/${trip2}/accept`, drivers.far.token, {})).statusCode).toBe(200);
    expect((await call('POST', `/trips/${trip2}/cancel`, users.rider2.token, {})).statusCode).toBe(200);

    expect((await call('PUT', `/dispatch/settings/${regionA}`, users.manager.token, { mode: 'MANUAL' })).statusCode).toBe(200);
    const trip3 = await requestTrip('rider1');
    expect(await runAutoDispatch(tmp.pool)).toBe(0);
    expect(await offersOf(drivers.near)).toHaveLength(0);
    expect((await tripOf(trip3)).status).toBe('REQUESTED');
  });
});
