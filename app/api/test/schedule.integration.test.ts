import { approveAllDocs } from './helpers/docs';
import { describe, it, expect, beforeAll, afterAll } from 'vitest';
import { buildApp } from '../src/app.js';
import { upsertAdmin } from '../src/modules/core/auth.js';
import { enforceSchedules } from '../src/modules/trips/autoDispatch.js';
import { tehranWeekMinute } from '../src/modules/trips/scheduleRules.js';
import { createTempDb } from './helpers/tempdb.js';

const url = process.env.DATABASE_URL;

describe.skipIf(!url)('driver working hours (integration)', () => {
  let tmp: Awaited<ReturnType<typeof createTempDb>>;
  let app: ReturnType<typeof buildApp>;
  let admin = '';
  let rider = '';
  let driver = '';
  let driverId = '';

  const call = (method: 'GET' | 'POST' | 'PUT', path: string, token?: string, payload?: object) =>
    app.inject({ method, url: path, payload, headers: token ? { authorization: `Bearer ${token}` } : {} });
  const put = (slots: object[]) => call('PUT', '/drivers/me/schedule', driver, { slots });
  const today = () => tehranWeekMinute(new Date()).weekday;
  const day = (weekday: number) => ({ weekday, startMinute: 0, endMinute: 1440 });

  beforeAll(async () => {
    process.env.DISPATCH_TICK_MS = '0';
    tmp = await createTempDb();
    app = buildApp({ checkDb: async () => true, pool: tmp.pool });
    await app.ready();
    await upsertAdmin(tmp.pool, { fullName: 'مدیر', mobile: '09130000001', password: 'admin-long-password' });
    admin = (await call('POST', '/auth/login', undefined, { mobile: '09130000001', password: 'admin-long-password' })).json().token;
    const r = await call('POST', '/auth/register', undefined, { fullName: 'مسافر', mobile: '09130005001', password: 'long-password-12' });
    rider = r.json().token;
    const d = await call('POST', '/auth/register', undefined, { fullName: 'راننده', mobile: '09130005002', password: 'long-password-12' });
    driver = d.json().token;
    const ap = await call('POST', '/drivers/apply', driver, { licenseNumber: 'LIC12345', licenseExpiresOn: '2035-01-01' });
    expect(ap.statusCode).toBe(201);
    driverId = ap.json().id;
    const veh = await call('POST', '/drivers/me/vehicles', driver, {
      plate: 'SC12377', brand: 'پژو', model: '206', cardExpiresOn: '2035-01-01', insuranceExpiresOn: '2035-01-01',
    });
    expect(veh.statusCode).toBe(201);
    await approveAllDocs(app, admin, driver, driverId);
    expect((await call('POST', `/drivers/${driverId}/approve`, admin, {})).statusCode).toBe(200);
    expect((await call('POST', `/drivers/me/vehicles/${veh.json().id}/activate`, driver, {})).statusCode).toBe(200);
  }, 60000);

  afterAll(async () => {
    await app.close();
    await tmp.drop();
  });

  it('starts with no schedule and no restriction', async () => {
    expect((await call('GET', '/drivers/me/schedule')).statusCode).toBe(401);
    expect((await call('GET', '/drivers/me/schedule', rider)).statusCode).toBe(404);
    const r = await call('GET', '/drivers/me/schedule', driver);
    expect(r.statusCode).toBe(200);
    expect(r.json()).toMatchObject({ slots: [], maxOnlineHours: 12, withinNow: true });
  });

  it('refuses a malformed or overlapping schedule', async () => {
    expect((await put([{ weekday: 7, startMinute: 0, endMinute: 60 }])).statusCode).toBe(400);
    expect((await put([{ weekday: 0, startMinute: 600, endMinute: 600 }])).statusCode).toBe(400);
    expect((await put([{ weekday: 0, startMinute: 600, endMinute: 540 }])).statusCode).toBe(400);
    const o = await put([{ weekday: 0, startMinute: 480, endMinute: 720 }, { weekday: 0, startMinute: 700, endMinute: 900 }]);
    expect(o.statusCode).toBe(400);
    expect(o.json().error).toBe('invalid_schedule');
    expect((await call('PUT', '/drivers/me/schedule', rider, { slots: [] })).statusCode).toBe(404);
  });

  it('cannot go online outside the working hours', async () => {
    const other = (today() + 1) % 7;
    const s = await put([day(other)]);
    expect(s.statusCode).toBe(200);
    expect(s.json().slots).toEqual([day(other)]);
    expect(s.json().withinNow).toBe(false);
    const a = await call('GET', '/drivers/me/availability', driver);
    expect(a.json()).toMatchObject({ canGoOnline: false, issue: 'outside_schedule' });
    const r = await call('POST', '/drivers/me/online', driver, { online: true });
    expect(r.statusCode).toBe(409);
    expect(r.json().error).toBe('outside_schedule');
  });

  it('can go online inside the working hours, and is sent offline when the hours end', async () => {
    // today and tomorrow, so a midnight during the test cannot matter
    expect((await put([day(today()), day((today() + 1) % 7)])).json().withinNow).toBe(true);
    expect((await call('POST', '/drivers/me/online', driver, { online: true })).statusCode).toBe(200);
    expect(await enforceSchedules(tmp.pool)).toBe(0);

    expect((await put([day((today() + 3) % 7)])).statusCode).toBe(200);
    expect(await enforceSchedules(tmp.pool)).toBe(1);
    expect((await call('GET', '/drivers/me/availability', driver)).json().isOnline).toBe(false);
  });

  it('is sent offline after too many hours online, and an empty schedule removes the limits', async () => {
    expect((await put([])).json().slots).toEqual([]);
    expect((await call('POST', '/drivers/me/online', driver, { online: true })).statusCode).toBe(200);
    expect(await enforceSchedules(tmp.pool)).toBe(0);
    await tmp.pool.query(`UPDATE drivers SET online_changed_at = now() - interval '13 hours' WHERE id = $1`, [driverId]);
    expect(await enforceSchedules(tmp.pool)).toBe(1);
    expect((await call('GET', '/drivers/me/availability', driver)).json().isOnline).toBe(false);
  });
});
