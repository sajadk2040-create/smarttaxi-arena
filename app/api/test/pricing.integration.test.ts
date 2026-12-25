import { describe, it, expect, beforeAll, afterAll } from 'vitest';
import { buildApp } from '../src/app.js';
import { upsertAdmin } from '../src/modules/core/auth.js';
import { createTempDb } from './helpers/tempdb.js';

const url = process.env.DATABASE_URL;

describe.skipIf(!url)('pricing policies (integration)', () => {
  let tmp: Awaited<ReturnType<typeof createTempDb>>;
  let app: ReturnType<typeof buildApp>;
  let admin = '';
  let regionA = '';
  let regionB = '';
  const users: Record<string, { token: string; id: string }> = {};

  const call = (method: 'GET' | 'POST', path: string, token?: string, payload?: object) =>
    app.inject({ method, url: path, payload, headers: token ? { authorization: `Bearer ${token}` } : {} });

  const policy = (over: object = {}) => ({
    name: 'سیاست شهری', baseFare: 50000, perKm: 12000, perMinute: 3000, minimumFare: 120000, stopFee: 20000,
    roundingUnit: 1000, vehicleMultipliers: { VIP: 1.5 }, ...over,
  });
  const estimate = (token: string | undefined, regionId: string, over: object = {}) =>
    call('POST', '/pricing/estimate', token, { regionId, distanceMeters: 5000, durationMinutes: 10, stopCount: 1, ...over });

  beforeAll(async () => {
    tmp = await createTempDb();
    app = buildApp({ checkDb: async () => true, pool: tmp.pool });
    await app.ready();
    await upsertAdmin(tmp.pool, { fullName: 'مدیر', mobile: '09130000001', password: 'admin-long-password' });
    admin = (await call('POST', '/auth/login', undefined, { mobile: '09130000001', password: 'admin-long-password' })).json().token;
    for (const [i, k] of ['rider', 'manager'].entries()) {
      const r = await call('POST', '/auth/register', undefined, { fullName: `کاربر ${k}`, mobile: `0913000020${i}`, password: 'long-password-12' });
      users[k] = { token: r.json().token, id: r.json().user.id };
    }
    regionA = (await call('POST', '/regions', admin, { code: 'PRICE_A', name: 'منطقه الف' })).json().id;
    regionB = (await call('POST', '/regions', admin, { code: 'PRICE_B', name: 'منطقه ب' })).json().id;
    expect((await call('POST', `/regions/${regionA}/managers`, admin, { userId: users.manager.id })).statusCode).toBe(201);
  }, 30000);

  afterAll(async () => {
    await app.close();
    await tmp.drop();
  });

  it('only a global manager may create policies; input is validated', async () => {
    const path = `/regions/${regionA}/pricing-policies`;
    expect((await call('POST', path, undefined, policy())).statusCode).toBe(401);
    expect((await call('POST', path, users.rider.token, policy())).statusCode).toBe(403);
    expect((await call('POST', path, users.manager.token, policy())).statusCode).toBe(403);
    expect((await call('POST', path, admin, policy({ baseFare: -1 }))).statusCode).toBe(400);
    expect((await call('POST', path, admin, policy({ roundingUnit: 0 }))).statusCode).toBe(400);
    expect((await call('POST', path, admin, policy({ vehicleMultipliers: { VIP: 0 } }))).statusCode).toBe(400);
    expect((await call('POST', path, admin, policy({ effectiveFrom: '2000-01-01T00:00:00Z' }))).json().error).toBe('date_in_past');
    expect((await call('POST', '/regions/00000000-0000-4000-8000-000000000000/pricing-policies', admin, policy())).statusCode).toBe(404);
  });

  it('estimate fails until the region has a policy', async () => {
    expect((await estimate(users.rider.token, regionA)).json().error).toBe('no_policy');
    expect((await estimate(undefined, regionA)).statusCode).toBe(401);
  });

  it('creates version 1 and prices a trip for any signed-in user', async () => {
    const created = await call('POST', `/regions/${regionA}/pricing-policies`, admin, policy());
    expect(created.statusCode).toBe(201);
    expect(created.json().version).toBe(1);
    expect(created.json().effectiveTo).toBeNull();

    const q = await estimate(users.rider.token, regionA);
    expect(q.statusCode).toBe(200);
    expect(q.json().total).toBe(160000);
    expect(q.json().policyVersion).toBe(1);
    const sum = (q.json().components as { amount: number }[]).reduce((s, c) => s + c.amount, 0);
    expect(sum).toBe(q.json().total);

    expect((await estimate(users.rider.token, regionA, { vehicleType: 'VIP' })).json().total).toBe(240000);
    expect((await estimate(users.rider.token, regionA, { distanceMeters: -5 })).statusCode).toBe(400);
    expect((await estimate(users.rider.token, regionA, { discountRial: 100000 })).json().total).toBe(160000); // no public discounts
  });

  it('a new version closes the previous one and takes over immediately', async () => {
    const v2 = await call('POST', `/regions/${regionA}/pricing-policies`, admin, policy({ name: 'نرخ جدید', baseFare: 60000 }));
    expect(v2.statusCode).toBe(201);
    expect(v2.json().version).toBe(2);

    const list = (await call('GET', `/regions/${regionA}/pricing-policies`, admin)).json().items as { version: number; effectiveTo: string | null }[];
    expect(list.map((p) => p.version)).toEqual([2, 1]);
    expect(list[1].effectiveTo).not.toBeNull();
    expect(list[0].effectiveTo).toBeNull();

    const q = await estimate(users.rider.token, regionA);
    expect(q.json().policyVersion).toBe(2);
    expect(q.json().total).toBe(170000);
  });

  it('the database refuses two overlapping policies in one region', async () => {
    await expect(
      tmp.pool.query(
        `INSERT INTO pricing_policies (region_id, name, version, base_fare, per_km, per_minute, minimum_fare, stop_fee, effective_from)
         VALUES ($1, 'x', 99, 1, 1, 1, 1, 1, now() - interval '1 day')`,
        [regionA],
      ),
    ).rejects.toThrow();
  });

  it('a policy scheduled in the future waits; a conflicting one is refused', async () => {
    const future = new Date(Date.now() + 3 * 86_400_000).toISOString();
    const v3 = await call('POST', `/regions/${regionA}/pricing-policies`, admin, policy({ baseFare: 70000, effectiveFrom: future }));
    expect(v3.statusCode).toBe(201);
    expect((await estimate(users.rider.token, regionA)).json().policyVersion).toBe(2); // v3 not in force yet

    const sooner = new Date(Date.now() + 86_400_000).toISOString(); // would overlap the scheduled v3
    expect((await call('POST', `/regions/${regionA}/pricing-policies`, admin, policy({ effectiveFrom: sooner }))).json().error).toBe('policy_conflict');
    const versions = (await call('GET', `/regions/${regionA}/pricing-policies`, admin)).json().items.map((p: { version: number }) => p.version);
    expect(versions).toEqual([3, 2, 1]); // the refused attempt left nothing behind
  });

  it('region managers see only their own region; policies are per region', async () => {
    expect((await call('GET', `/regions/${regionA}/pricing-policies`, users.manager.token)).statusCode).toBe(200);
    expect((await call('GET', `/regions/${regionB}/pricing-policies`, users.manager.token)).statusCode).toBe(403);
    expect((await call('GET', `/regions/${regionA}/pricing-policies`, users.rider.token)).statusCode).toBe(403);
    expect((await estimate(users.rider.token, regionB)).json().error).toBe('no_policy');
  });

  it('an inactive region cannot be priced', async () => {
    await call('POST', `/regions/${regionB}/pricing-policies`, admin, policy());
    await tmp.pool.query(`UPDATE regions SET status = 'INACTIVE' WHERE id = $1`, [regionB]);
    expect((await estimate(users.rider.token, regionB)).json().error).toBe('region_inactive');
  });

  it('audits the creations', async () => {
    const r = await tmp.pool.query(`SELECT count(*)::int AS n FROM audit_logs WHERE action = 'pricing.create'`);
    expect(r.rows[0].n).toBe(4); // A v1, A v2, A v3, B v1
  });
});
