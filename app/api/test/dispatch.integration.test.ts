import { approveAllDocs } from './helpers/docs';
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

type U = { token: string; id: string };
type D = U & { driverId: string; vehicleId: string };

describe.skipIf(!url)('dispatch: online, assign, accept/reject, expiry (integration)', () => {
  let tmp: Awaited<ReturnType<typeof createTempDb>>;
  let app: ReturnType<typeof buildApp>;
  let admin = '';
  let regionA = '';
  let regionB = '';
  let seq = 0;
  const users: Record<string, U> = {};
  const drivers: Record<string, D> = {};

  const call = (method: 'GET' | 'POST', path: string, token?: string, payload?: object) =>
    app.inject({ method, url: path, payload, headers: token ? { authorization: `Bearer ${token}` } : {} });

  const register = async (key: string): Promise<U> => {
    const r = await call('POST', '/auth/register', undefined, { fullName: `کاربر ${key}`, mobile: `0913000${2000 + seq++}`, password: 'long-password-12' });
    expect(r.statusCode).toBe(201);
    return { token: r.json().token, id: r.json().user.id };
  };

  const makeDriver = async (key: string, regionId?: string, opts: { approve?: boolean; activate?: boolean } = {}): Promise<D> => {
    const approve = opts.approve ?? true;
    const activate = opts.activate ?? true;
    const u = await register(key);
    const ap = await call('POST', '/drivers/apply', u.token, { licenseNumber: 'LIC12345', licenseExpiresOn: '2035-01-01', ...(regionId ? { regionId } : {}) });
    expect(ap.statusCode).toBe(201);
    const driverId = ap.json().id as string;
    const veh = await call('POST', '/drivers/me/vehicles', u.token, {
      plate: `PL${seq}77`, brand: 'پژو', model: '206', cardExpiresOn: '2035-01-01', insuranceExpiresOn: '2035-01-01',
    });
    expect(veh.statusCode).toBe(201);
    const vehicleId = veh.json().id as string;
    if (approve) await approveAllDocs(app, admin, u.token, driverId);
    if (approve) expect((await call('POST', `/drivers/${driverId}/approve`, admin, {})).statusCode).toBe(200);
    if (approve && activate) expect((await call('POST', `/drivers/me/vehicles/${vehicleId}/activate`, u.token, {})).statusCode).toBe(200);
    return { ...u, driverId, vehicleId };
  };

  const online = (d: D, on = true) => call('POST', '/drivers/me/online', d.token, { online: on });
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
  const requestTrip = async (key: string) => {
    const r = await call('POST', '/trips', users[key].token, body());
    expect(r.statusCode).toBe(201);
    return r.json().id as string;
  };
  const tripOf = async (id: string) => (await call('GET', `/trips/${id}`, users.manager.token)).json();
  const eventTypes = async (id: string) => ((await tripOf(id)).events as { type: string }[]).map((e) => e.type);

  beforeAll(async () => {
    tmp = await createTempDb();
    app = buildApp({ checkDb: async () => true, pool: tmp.pool });
    await app.ready();
    await upsertAdmin(tmp.pool, { fullName: 'مدیر', mobile: '09130000001', password: 'admin-long-password' });
    admin = (await call('POST', '/auth/login', undefined, { mobile: '09130000001', password: 'admin-long-password' })).json().token;
    for (const k of ['rider1', 'rider2', 'manager', 'outsider']) users[k] = await register(k);

    regionA = (await call('POST', '/regions', admin, { code: 'DSP_A', name: 'منطقه الف' })).json().id;
    regionB = (await call('POST', '/regions', admin, { code: 'DSP_B', name: 'منطقه ب' })).json().id;
    expect((await call('POST', `/regions/${regionA}/managers`, admin, { userId: users.manager.id })).statusCode).toBe(201);
    const bdA = await call('POST', `/regions/${regionA}/boundaries`, admin, { name: 'مرز', geometry: square(52.5, 29.5, 52.7, 29.7) });
    expect((await call('POST', `/boundaries/${bdA.json().id}/publish`, admin, {})).statusCode).toBe(200);
    const bdB = await call('POST', `/regions/${regionB}/boundaries`, admin, { name: 'مرز', geometry: square(53.0, 30.0, 53.2, 30.2) });
    expect((await call('POST', `/boundaries/${bdB.json().id}/publish`, admin, {})).statusCode).toBe(200);
    const pol = await call('POST', `/regions/${regionA}/pricing-policies`, admin, {
      name: 'سیاست', baseFare: 50000, perKm: 12000, perMinute: 3000, minimumFare: 120000, stopFee: 20000, roundingUnit: 1000,
    });
    expect(pol.statusCode).toBe(201);
    await sleep(30);

    drivers.a = await makeDriver('drvA', regionA);
    drivers.free = await makeDriver('drvFree');
    drivers.b = await makeDriver('drvB', regionB);
    drivers.offline = await makeDriver('drvOffline', regionA);
  }, 60000);

  afterAll(async () => {
    await app.close();
    await tmp.drop();
  });

  it('going online needs an approved driver with an active vehicle', async () => {
    expect((await call('POST', '/drivers/me/online', undefined, { online: true })).statusCode).toBe(401);
    expect((await call('POST', '/drivers/me/online', users.rider2.token, { online: true })).statusCode).toBe(404);
    expect((await call('POST', '/drivers/me/online', drivers.a.token, { online: 'yes' })).statusCode).toBe(400);

    const pending = await makeDriver('pending', regionA, { approve: false });
    const r1 = await online(pending);
    expect(r1.statusCode).toBe(403);
    expect(r1.json().error).toBe('driver_not_approved');

    const noVehicle = await makeDriver('novehicle', regionA, { activate: false });
    const r2 = await online(noVehicle);
    expect(r2.statusCode).toBe(409);
    expect(r2.json().error).toBe('no_active_vehicle');
    expect((await call('GET', '/drivers/me/availability', noVehicle.token)).json()).toMatchObject({ isOnline: false, canGoOnline: false, issue: 'no_active_vehicle' });
  });

  it('a driver goes online and offline', async () => {
    for (const k of ['a', 'free', 'b']) {
      const r = await online(drivers[k]);
      expect(r.statusCode).toBe(200);
      expect(r.json().isOnline).toBe(true);
    }
    expect((await call('GET', '/drivers/me/availability', drivers.a.token)).json()).toMatchObject({ isOnline: true, canGoOnline: true, hasActiveTrip: false });
    expect((await online(drivers.offline, false)).json().isOnline).toBe(false);
  });

  let trip1 = '';
  it('the queue shows requested trips to managers only', async () => {
    trip1 = await requestTrip('rider1');
    expect((await call('GET', '/trips', users.rider2.token)).statusCode).toBe(403);
    expect((await call('GET', '/trips')).statusCode).toBe(401);
    const m = await call('GET', '/trips', users.manager.token);
    expect(m.statusCode).toBe(200);
    expect(m.json().items.map((t: { id: string }) => t.id)).toEqual([trip1]);
    expect(m.json().items[0].status).toBe('REQUESTED');
    expect((await call('GET', '/trips', admin)).json().items.length).toBe(1);
  });

  it('candidates are the online, free drivers of the region and free city drivers', async () => {
    expect((await call('GET', `/trips/${trip1}/candidates`, users.outsider.token)).statusCode).toBe(404);
    const c = await call('GET', `/trips/${trip1}/candidates`, users.manager.token);
    expect(c.statusCode).toBe(200);
    expect(c.json().items.map((i: { driverId: string }) => i.driverId)).toEqual([drivers.a.driverId, drivers.free.driverId]);
    expect(c.json().items[0].vehicle.id).toBe(drivers.a.vehicleId);
  });

  it('assignment refuses wrong region, offline driver and outsiders', async () => {
    const assign = (token: string, tripId: string, driverId: string) => call('POST', `/trips/${tripId}/assign`, token, { driverId });
    expect((await assign(users.outsider.token, trip1, drivers.a.driverId)).statusCode).toBe(404);
    expect((await assign(users.manager.token, trip1, rid())).json().error).toBe('driver_not_found');
    expect((await assign(users.manager.token, trip1, drivers.b.driverId)).json().error).toBe('driver_wrong_region');
    expect((await assign(users.manager.token, trip1, drivers.offline.driverId)).json().error).toBe('driver_offline');
    expect((await call('POST', `/trips/${trip1}/assign`, users.manager.token, { driverId: 'x' })).statusCode).toBe(400);
  });

  it('the manager assigns; the driver sees the offer and cannot go offline', async () => {
    const r = await call('POST', `/trips/${trip1}/assign`, users.manager.token, { driverId: drivers.a.driverId });
    expect(r.statusCode).toBe(200);
    expect(r.json().status).toBe('ASSIGNED');
    expect(r.json().driverId).toBe(drivers.a.driverId);
    expect(r.json().vehicleId).toBe(drivers.a.vehicleId);
    expect(new Date(r.json().offerExpiresAt).getTime()).toBeGreaterThan(Date.now());

    const cur = await call('GET', '/drivers/me/trips/current', drivers.a.token);
    expect(cur.json().trip.id).toBe(trip1);
    expect((await call('GET', '/drivers/me/trips/current', drivers.free.token)).json().trip).toBeNull();
    expect((await online(drivers.a, false)).json().error).toBe('has_active_trip');
    expect((await call('GET', `/trips/${trip1}/candidates`, users.manager.token)).json().items.map((i: { driverId: string }) => i.driverId)).toEqual([
      drivers.a.driverId,
      drivers.free.driverId,
    ]);
  });

  it('only the assigned driver may accept; then it cannot be answered twice', async () => {
    expect((await call('POST', `/trips/${trip1}/accept`, drivers.free.token, {})).statusCode).toBe(404);
    expect((await call('POST', `/trips/${trip1}/accept`, users.rider1.token, {})).statusCode).toBe(404);
    const a = await call('POST', `/trips/${trip1}/accept`, drivers.a.token, {});
    expect(a.statusCode).toBe(200);
    expect(a.json().status).toBe('ACCEPTED');
    expect((await call('POST', `/trips/${trip1}/accept`, drivers.a.token, {})).json().error).toBe('cannot_respond');
    expect((await call('POST', `/trips/${trip1}/reject`, drivers.a.token, {})).json().error).toBe('cannot_respond');
    expect(await eventTypes(trip1)).toEqual(['TRIP_REQUESTED', 'TRIP_ASSIGNED', 'TRIP_ACCEPTED']);
    expect((await call('GET', '/trips', users.manager.token)).json().items).toEqual([]);
  });

  let trip2 = '';
  it('a busy driver cannot get a second trip (API and database)', async () => {
    trip2 = await requestTrip('rider2');
    const r = await call('POST', `/trips/${trip2}/assign`, users.manager.token, { driverId: drivers.a.driverId });
    expect(r.statusCode).toBe(409);
    expect(r.json().error).toBe('driver_busy');
    await expect(
      tmp.pool.query(
        `UPDATE trips SET status = 'ASSIGNED', driver_id = $2, assignment_expires_at = now() + interval '1 minute' WHERE id = $1`,
        [trip2, drivers.a.driverId],
      ),
    ).rejects.toThrow();
  });

  it('a driver rejects: the trip goes back to the queue', async () => {
    expect((await call('POST', `/trips/${trip2}/assign`, users.manager.token, { driverId: drivers.free.driverId })).statusCode).toBe(200);
    const rj = await call('POST', `/trips/${trip2}/reject`, drivers.free.token, { reason: 'دور است' });
    expect(rj.statusCode).toBe(200);
    expect(rj.json().status).toBe('REQUESTED');
    expect(rj.json().driverId).toBeNull();
    expect(await eventTypes(trip2)).toEqual(['TRIP_REQUESTED', 'TRIP_ASSIGNED', 'TRIP_REJECTED']);
    expect((await call('GET', '/drivers/me/trips/current', drivers.free.token)).json().trip).toBeNull();
  });

  it('an offer that ran out cannot be accepted and the trip returns to the queue', async () => {
    expect((await call('POST', `/trips/${trip2}/assign`, users.manager.token, { driverId: drivers.free.driverId })).statusCode).toBe(200);
    await tmp.pool.query(`UPDATE trips SET assignment_expires_at = now() - interval '1 second' WHERE id = $1`, [trip2]);
    const a = await call('POST', `/trips/${trip2}/accept`, drivers.free.token, {});
    expect(a.statusCode).toBe(409);
    expect(a.json().error).toBe('offer_expired');
    const t = await tripOf(trip2);
    expect(t.status).toBe('REQUESTED');
    expect(t.driverId).toBeNull();
    expect((await eventTypes(trip2)).at(-1)).toBe('OFFER_EXPIRED');
  });

  it('expired offers are also released when the queue is read; a manager may reassign', async () => {
    expect((await call('POST', `/trips/${trip2}/assign`, users.manager.token, { driverId: drivers.free.driverId })).statusCode).toBe(200);
    await tmp.pool.query(`UPDATE trips SET assignment_expires_at = now() - interval '1 second' WHERE id = $1`, [trip2]);
    const q = await call('GET', '/trips', users.manager.token);
    const item = q.json().items.find((t: { id: string }) => t.id === trip2);
    expect(item.status).toBe('REQUESTED');
    expect(item.driverId).toBeNull();

    expect((await call('POST', `/trips/${trip2}/assign`, users.manager.token, { driverId: drivers.free.driverId })).statusCode).toBe(200);
    // while still assigned, the manager can hand it to another driver
    await online(drivers.offline);
    const re = await call('POST', `/trips/${trip2}/assign`, users.manager.token, { driverId: drivers.offline.driverId });
    expect(re.statusCode).toBe(200);
    expect(re.json().driverId).toBe(drivers.offline.driverId);
    expect((await eventTypes(trip2)).at(-1)).toBe('TRIP_REASSIGNED');
  });

  it('a passenger cancelling an assigned trip frees the driver', async () => {
    const c = await call('POST', `/trips/${trip2}/cancel`, users.rider2.token, {});
    expect(c.statusCode).toBe(200);
    expect((await call('GET', '/drivers/me/trips/current', drivers.offline.token)).json().trip).toBeNull();
    expect((await online(drivers.offline, false)).statusCode).toBe(200);
  });
});
