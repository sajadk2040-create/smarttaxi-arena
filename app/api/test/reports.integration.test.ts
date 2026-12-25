import { describe, it, expect, beforeAll, afterAll } from 'vitest';
import { tehranToday } from '../src/modules/trips/reportRules';
import { createWorld, type Driver, type User } from './helpers/world';

const url = process.env.DATABASE_URL;

describe.skipIf(!url)('reports (integration)', () => {
  let w: Awaited<ReturnType<typeof createWorld>>;
  let riders: User[];
  let driver: Driver;
  const summary = (token: string | undefined, qs = '') => w.call('GET', `/reports/summary${qs}`, token);

  beforeAll(async () => {
    w = await createWorld();
    riders = [await w.register('م۱'), await w.register('م۲'), await w.register('م۳'), await w.register('م۴')];
    driver = await w.makeDriver('راننده', { online: true });

    const t1 = (await w.requestTrip(riders[0])).id;
    await w.runTrip(t1, driver, 10000);
    expect((await w.call('POST', `/trips/${t1}/rating`, riders[0].token, { stars: 5 })).statusCode).toBe(201);
    const t2 = (await w.requestTrip(riders[1])).id;
    await w.runTrip(t2, driver, 10000);
    const t3 = (await w.requestTrip(riders[2])).id;
    expect((await w.call('POST', `/trips/${t3}/cancel`, riders[2].token, {})).statusCode).toBe(200);
    await w.requestTrip(riders[3]); // still waiting
  }, 90000);
  afterAll(async () => w.close());

  it('only people with the reports permission, within their regions', async () => {
    expect((await summary(undefined)).statusCode).toBe(401);
    expect((await summary(riders[0].token)).statusCode).toBe(403);
    expect((await summary(w.manager.token)).statusCode).toBe(200);
    expect((await summary(w.admin)).statusCode).toBe(200);
    expect((await summary(w.manager.token, `?regionId=${crypto.randomUUID()}`)).statusCode).toBe(403);
    const other = await summary(w.admin, `?regionId=${crypto.randomUUID()}`);
    expect(other.statusCode).toBe(200);
    expect(other.json().totals.requested).toBe(0);
  });

  it('refuses a bad period', async () => {
    expect((await summary(w.admin, '?from=2026-12-05&to=2026-12-01')).json().error).toBe('invalid_range');
    expect((await summary(w.admin, '?from=nonsense')).statusCode).toBe(400);
    expect((await summary(w.admin, '?from=2026-01-01&to=2026-12-01')).statusCode).toBe(400);
    expect((await summary(w.admin, '?regionId=abc')).statusCode).toBe(400);
  });

  it('counts, revenue, commission and averages of the last 7 days', async () => {
    const r = await summary(w.manager.token);
    const j = r.json();
    expect(j.range.to).toBe(tehranToday(new Date()));
    expect(j.totals).toMatchObject({
      requested: 4,
      completed: 2,
      cancelled: 1,
      completionRate: 50,
      revenue: 460000,
      commission: 46000,
      averageFare: 230000,
      averageDistanceMeters: 10000,
      walletTrips: 0,
      cashTrips: 2,
    });
    expect(typeof j.totals.averageWaitMinutes).toBe('number');
  });

  it('has one row per day, with today at the end', async () => {
    const j = (await summary(w.admin)).json();
    expect(j.daily).toHaveLength(7);
    const today = j.daily[6];
    expect(today.date).toBe(tehranToday(new Date()));
    expect(today).toMatchObject({ requested: 4, completed: 2, cancelled: 1, revenue: 460000 });
    expect(j.daily.slice(0, 6).every((d: { requested: number }) => d.requested === 0)).toBe(true);
    const one = (await summary(w.admin, `?from=${today.date}&to=${today.date}`)).json();
    expect(one.daily).toHaveLength(1);
  });

  it('lists the top drivers with their rating', async () => {
    const j = (await summary(w.admin)).json();
    expect(j.topDrivers).toHaveLength(1);
    expect(j.topDrivers[0]).toMatchObject({ driverId: driver.driverId, trips: 2, revenue: 460000, ratingAverage: 5 });
  });

  it('a past period is empty', async () => {
    const j = (await summary(w.admin, '?from=2020-01-01&to=2020-01-07')).json();
    expect(j.totals).toMatchObject({ requested: 0, completed: 0, revenue: 0, completionRate: 0, averageFare: 0 });
    expect(j.daily).toHaveLength(7);
    expect(j.topDrivers).toEqual([]);
  });
});
