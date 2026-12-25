import { buildApp } from '../../src/app.js';
import type { SmsSender } from '../../src/modules/core/sms.js';
import { upsertAdmin } from '../../src/modules/core/auth.js';
import { approveAllDocs } from './docs.js';
import { createTempDb } from './tempdb.js';

type Method = 'GET' | 'POST' | 'PUT' | 'DELETE';
export type User = { token: string; id: string; mobile: string };
export type Driver = User & { driverId: string; vehicleId: string };

const square = (x1: number, y1: number, x2: number, y2: number) => ({
  type: 'Polygon',
  coordinates: [[[x1, y1], [x2, y1], [x2, y2], [x1, y2], [x1, y1]]],
});
const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

/**
 * A throwaway database with an admin, one region (with boundary and price policy) and its manager,
 * plus helpers to make drivers and run a trip from request to completion.
 */
export async function createWorld(opts: { sms?: SmsSender } = {}) {
  process.env.DISPATCH_TICK_MS = '0';
  const tmp = await createTempDb();
  const app = buildApp({ checkDb: async () => true, pool: tmp.pool, sms: opts.sms });
  await app.ready();
  let seq = 0;

  const call = (method: Method, path: string, token?: string, payload?: object | Buffer, headers: Record<string, string> = {}) =>
    app.inject({ method, url: path, payload: payload as never, headers: { ...(token ? { authorization: `Bearer ${token}` } : {}), ...headers } });

  await upsertAdmin(tmp.pool, { fullName: 'مدیر', mobile: '09130000001', password: 'admin-long-password' });
  const admin = (await call('POST', '/auth/login', undefined, { mobile: '09130000001', password: 'admin-long-password' })).json().token as string;

  const register = async (name: string): Promise<User> => {
    const mobile = `09130${String(10000 + seq++).padStart(6, '0')}`;
    const r = await call('POST', '/auth/register', undefined, { fullName: name, mobile, password: 'long-password-12' });
    if (r.statusCode !== 201) throw new Error(`register failed: ${r.body}`);
    return { token: r.json().token, id: r.json().user.id, mobile };
  };

  const manager = await register('مدیر منطقه');
  const regionId = (await call('POST', '/regions', admin, { code: 'WRL_A', name: 'منطقه الف' })).json().id as string;
  await call('POST', `/regions/${regionId}/managers`, admin, { userId: manager.id });
  const bd = await call('POST', `/regions/${regionId}/boundaries`, admin, { name: 'مرز', geometry: square(52.5, 29.5, 52.7, 29.7) });
  await call('POST', `/boundaries/${bd.json().id}/publish`, admin, {});
  await call('POST', `/regions/${regionId}/pricing-policies`, admin, {
    name: 'سیاست', baseFare: 50000, perKm: 12000, perMinute: 3000, minimumFare: 120000, stopFee: 20000, roundingUnit: 1000,
  });
  await sleep(30);

  const makeDriver = async (name: string, opts: { region?: boolean; approve?: boolean; activate?: boolean; online?: boolean; docs?: boolean } = {}): Promise<Driver> => {
    const { region = true, approve = true, activate = true, online = false, docs = true } = opts;
    const u = await register(name);
    const ap = await call('POST', '/drivers/apply', u.token, { licenseNumber: 'LIC12345', licenseExpiresOn: '2035-01-01', ...(region ? { regionId } : {}) });
    if (ap.statusCode !== 201) throw new Error(`apply failed: ${ap.body}`);
    const veh = await call('POST', '/drivers/me/vehicles', u.token, {
      plate: `WD${seq}77`, brand: 'پژو', model: '206', color: 'سفید', cardExpiresOn: '2035-01-01', insuranceExpiresOn: '2035-01-01',
    });
    const driverId = ap.json().id as string;
    const vehicleId = veh.json().id as string;
    if (approve) {
      await approveAllDocs(app, admin, u.token, driverId);
      const ok = await call('POST', `/drivers/${driverId}/approve`, admin, {});
      if (ok.statusCode !== 200) throw new Error(`approve failed: ${ok.body}`);
      // docs: false = an approved driver with no document photos (for the documents tests)
      if (!docs) await tmp.pool.query('DELETE FROM driver_documents WHERE driver_id = $1', [driverId]);
    }
    if (approve && activate) await call('POST', `/drivers/me/vehicles/${vehicleId}/activate`, u.token, {});
    if (approve && activate && online) await call('POST', '/drivers/me/online', u.token, { online: true });
    return { ...u, driverId, vehicleId };
  };

  const requestTrip = async (user: User, extra: object = {}) => {
    const r = await call('POST', '/trips', user.token, {
      clientRequestId: crypto.randomUUID(), tripType: 'ONE_WAY', paymentMethod: 'CASH',
      origin: { title: 'میدان', address: 'شیراز، میدان', lat: 29.65, lng: 52.55 },
      destination: { title: 'فرودگاه', address: 'شیراز، فرودگاه', lat: 29.54, lng: 52.59 },
      estimatedDistanceMeters: 5000, estimatedDurationMinutes: 10, ...extra,
    });
    return { res: r, id: r.json().id as string };
  };

  /** assign -> accept -> arrive -> start -> complete (20 minutes, `meters` driven). */
  const runTrip = async (tripId: string, driver: Driver, meters = 10000) => {
    const steps = [
      call('POST', `/trips/${tripId}/assign`, manager.token, { driverId: driver.driverId }),
    ];
    const results = [await steps[0]];
    results.push(await call('POST', `/trips/${tripId}/accept`, driver.token, {}));
    results.push(await call('POST', `/trips/${tripId}/arrive`, driver.token, {}));
    results.push(await call('POST', `/trips/${tripId}/start`, driver.token, {}));
    await tmp.pool.query(`UPDATE trips SET started_at = now() - interval '19 minutes 30 seconds' WHERE id = $1`, [tripId]);
    const done = await call('POST', `/trips/${tripId}/complete`, driver.token, { actualDistanceMeters: meters });
    const failed = results.find((r) => r.statusCode !== 200);
    if (failed) throw new Error(`trip step failed: ${failed.statusCode} ${failed.body}`);
    return done;
  };

  return {
    app, pool: tmp.pool, call, admin, manager, regionId, register, makeDriver, requestTrip, runTrip,
    close: async () => {
      await app.close();
      await tmp.drop();
    },
  };
}
