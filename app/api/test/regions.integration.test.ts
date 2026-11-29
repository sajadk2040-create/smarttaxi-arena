import { describe, it, expect, beforeAll, afterAll } from 'vitest';
import { buildApp } from '../src/app.js';
import { upsertAdmin } from '../src/modules/core/auth.js';
import { createTempDb } from './helpers/tempdb.js';

const url = process.env.DATABASE_URL;

const square = (x1: number, y1: number, x2: number, y2: number) => ({
  type: 'Polygon',
  coordinates: [[[x1, y1], [x2, y1], [x2, y2], [x1, y2], [x1, y1]]],
});
const small = square(52.5, 29.6, 52.6, 29.7);
const big = square(52.45, 29.55, 52.65, 29.75);
const bowtie = { type: 'Polygon', coordinates: [[[0, 0], [1, 1], [1, 0], [0, 1], [0, 0]]] };
const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

describe.skipIf(!url)('regions (integration)', () => {
  let tmp: Awaited<ReturnType<typeof createTempDb>>;
  let app: ReturnType<typeof buildApp>;
  let admin = '';
  let passenger = '';
  let managerToken = '';
  let managerId = '';
  let regionA = '';
  let regionB = '';
  let v1 = '';
  let v2 = '';

  const call = (method: 'GET' | 'POST' | 'PUT' | 'PATCH' | 'DELETE', path: string, token?: string, payload?: object) =>
    app.inject({
      method,
      url: path,
      payload,
      headers: token ? { authorization: `Bearer ${token}` } : {},
    });

  beforeAll(async () => {
    tmp = await createTempDb();
    app = buildApp({ checkDb: async () => true, pool: tmp.pool });
    await app.ready();

    await upsertAdmin(tmp.pool, { fullName: 'مدیر', mobile: '09130000001', password: 'admin-long-password' });
    admin = (await call('POST', '/auth/login', undefined, { mobile: '09130000001', password: 'admin-long-password' })).json().token;
    const p = await call('POST', '/auth/register', undefined, { fullName: 'مسافر', mobile: '09130000002', password: 'passenger-pass-1' });
    passenger = p.json().token;
    const m = await call('POST', '/auth/register', undefined, { fullName: 'مدیر منطقه', mobile: '09130000003', password: 'manager-pass-123' });
    managerToken = m.json().token;
    managerId = m.json().user.id;
  }, 30000);

  afterAll(async () => {
    await app.close();
    await tmp.drop();
  });

  it('only a global admin can create regions; codes are unique', async () => {
    expect((await call('POST', '/regions', undefined, { code: 'A', name: 'x' })).statusCode).toBe(401);
    expect((await call('POST', '/regions', passenger, { code: 'AREA_A', name: 'منطقه الف' })).statusCode).toBe(403);

    const a = await call('POST', '/regions', admin, { code: 'area_a', name: 'منطقه الف', color: '#16A34A' });
    expect(a.statusCode).toBe(201);
    expect(a.json().code).toBe('AREA_A');
    regionA = a.json().id;
    const b = await call('POST', '/regions', admin, { code: 'AREA_B', name: 'منطقه ب' });
    regionB = b.json().id;

    expect((await call('POST', '/regions', admin, { code: 'AREA_A', name: 'تکراری' })).statusCode).toBe(409);
    expect((await call('POST', '/regions', admin, { code: 'bad code!', name: 'بد' })).statusCode).toBe(400);
  });

  it('rejects invalid geometry and non-polygon types', async () => {
    const bad = await call('POST', `/regions/${regionA}/boundaries`, admin, { name: 'ضربدری', geometry: bowtie });
    expect(bad.statusCode).toBe(400);
    expect(bad.json().error).toBe('geometry_invalid');

    const point = await call('POST', `/regions/${regionA}/boundaries`, admin, {
      name: 'نقطه',
      geometry: { type: 'Point', coordinates: [52.5, 29.6] },
    });
    expect(point.statusCode).toBe(400);

    const outOfRange = await call('POST', `/regions/${regionA}/boundaries`, admin, {
      name: 'خارج',
      geometry: square(200, 0, 201, 1),
    });
    expect(outOfRange.statusCode).toBe(400);
  });

  it('creates versioned drafts', async () => {
    const d1 = await call('POST', `/regions/${regionA}/boundaries`, admin, { name: 'نسخه ۱', geometry: small });
    expect(d1.statusCode).toBe(201);
    expect(d1.json().version).toBe(1);
    expect(d1.json().status).toBe('DRAFT');
    v1 = d1.json().id;
    const d2 = await call('POST', `/regions/${regionA}/boundaries`, admin, { name: 'نسخه ۲', geometry: big });
    expect(d2.json().version).toBe(2);
    v2 = d2.json().id;
  });

  it('a draft can be edited, an unpublished region resolves nothing', async () => {
    const put = await call('PUT', `/boundaries/${v1}`, admin, { name: 'نسخه ۱ (ویرایش)' });
    expect(put.statusCode).toBe(200);
    expect(put.json().name).toBe('نسخه ۱ (ویرایش)');
    const res = await call('GET', '/regions/resolve?lat=29.65&lng=52.55', passenger);
    expect(res.json().regions).toEqual([]);
  });

  it('publishes v1: points inside resolve to the region, outside do not', async () => {
    const pub = await call('POST', `/boundaries/${v1}/publish`, admin, {});
    expect(pub.statusCode).toBe(200);
    expect(pub.json().status).toBe('ACTIVE');
    const inside = await call('GET', '/regions/resolve?lat=29.65&lng=52.55', passenger);
    expect(inside.json().regions.map((r: { code: string }) => r.code)).toEqual(['AREA_A']);
    const outside = await call('GET', '/regions/resolve?lat=29.57&lng=52.47', passenger);
    expect(outside.json().regions).toEqual([]);
    expect((await call('GET', '/regions/resolve?lat=999&lng=0', passenger)).statusCode).toBe(400);
  });

  it('publishing v2 closes v1 and the larger area takes over', async () => {
    await sleep(25);
    const pub = await call('POST', `/boundaries/${v2}/publish`, admin, {});
    expect(pub.statusCode).toBe(200);
    const list = await call('GET', `/regions/${regionA}/boundaries`, admin);
    const byVersion = Object.fromEntries(list.json().items.map((b: { version: number }) => [b.version, b]));
    expect(byVersion[1].status).toBe('ACTIVE');
    expect(byVersion[1].effectiveTo).not.toBeNull();
    expect(byVersion[2].status).toBe('ACTIVE');
    expect(byVersion[2].effectiveTo).toBeNull();

    const edge = await call('GET', '/regions/resolve?lat=29.57&lng=52.47', passenger);
    expect(edge.json().regions.map((r: { code: string }) => r.code)).toEqual(['AREA_A']);

    // the database itself forbids two overlapping ACTIVE boundaries
    await expect(
      tmp.pool.query(`UPDATE region_boundaries SET effective_to = NULL WHERE id = $1`, [v1]),
    ).rejects.toThrow();
  });

  it('rejects past dates, republishing and double archiving', async () => {
    const d3 = await call('POST', `/regions/${regionA}/boundaries`, admin, { name: 'نسخه ۳', geometry: small });
    const v3 = d3.json().id;
    const past = new Date(Date.now() - 3600_000).toISOString();
    expect((await call('POST', `/boundaries/${v3}/publish`, admin, { effectiveFrom: past })).statusCode).toBe(400);
    expect((await call('POST', `/boundaries/${v2}/publish`, admin, {})).statusCode).toBe(409);

    const arch = await call('POST', `/boundaries/${v3}/archive`, admin, { reason: 'تست' });
    expect(arch.statusCode).toBe(200);
    expect(arch.json().status).toBe('ARCHIVED');
    expect((await call('POST', `/boundaries/${v3}/archive`, admin, {})).statusCode).toBe(409);
    expect((await call('POST', `/boundaries/${v3}/publish`, admin, {})).statusCode).toBe(409);
    expect((await call('PUT', `/boundaries/${v3}`, admin, { name: 'نام جدید' })).statusCode).toBe(409);
  });

  it('a region manager sees only the assigned region and cannot edit', async () => {
    expect((await call('GET', '/regions', managerToken)).statusCode).toBe(403); // no role yet

    const add = await call('POST', `/regions/${regionA}/managers`, admin, { userId: managerId });
    expect(add.statusCode).toBe(201);
    expect((await call('POST', `/regions/${regionA}/managers`, admin, { userId: managerId })).statusCode).toBe(409);
    expect((await call('POST', `/regions/${regionA}/managers`, managerToken, { userId: managerId })).statusCode).toBe(403);

    const list = await call('GET', '/regions', managerToken);
    expect(list.statusCode).toBe(200);
    expect(list.json().items.map((r: { code: string }) => r.code)).toEqual(['AREA_A']);

    expect((await call('GET', `/regions/${regionA}`, managerToken)).statusCode).toBe(200);
    expect((await call('GET', `/regions/${regionB}`, managerToken)).statusCode).toBe(403);
    expect((await call('GET', `/regions/${regionA}/boundaries`, managerToken)).statusCode).toBe(200);
    expect((await call('GET', `/regions/${regionB}/boundaries`, managerToken)).statusCode).toBe(403);
    expect((await call('PATCH', `/regions/${regionA}`, managerToken, { name: 'هک' })).statusCode).toBe(403);
    expect(
      (await call('POST', `/regions/${regionA}/boundaries`, managerToken, { name: 'هک', geometry: small })).statusCode,
    ).toBe(403);
    expect((await call('POST', `/boundaries/${v2}/publish`, managerToken, {})).statusCode).toBe(403);

    // a region-scoped users.view must not unlock the global user list
    expect((await call('GET', '/admin/users', managerToken)).statusCode).toBe(403);
    const me = await call('GET', '/auth/me', managerToken);
    expect(me.json().permissions).toContain('users.view');
    expect(me.json().globalPermissions).not.toContain('users.view');
  });

  it('lists and removes managers; the removed manager loses access', async () => {
    const managers = await call('GET', `/regions/${regionA}/managers`, admin);
    expect(managers.json().items.map((m: { userId: string }) => m.userId)).toEqual([managerId]);
    expect((await call('DELETE', `/regions/${regionA}/managers/${managerId}`, admin)).statusCode).toBe(204);
    expect((await call('DELETE', `/regions/${regionA}/managers/${managerId}`, admin)).statusCode).toBe(404);
    expect((await call('GET', '/regions', managerToken)).statusCode).toBe(403);
  });

  it('admin can update a region', async () => {
    const r = await call('PATCH', `/regions/${regionB}`, admin, { name: 'منطقه ب (جدید)', status: 'INACTIVE' });
    expect(r.statusCode).toBe(200);
    expect(r.json().status).toBe('INACTIVE');
    const d = await call('POST', `/regions/${regionB}/boundaries`, admin, { name: 'x1', geometry: small });
    expect(d.statusCode).toBe(409); // inactive region
    expect((await call('PATCH', `/regions/${regionB}`, admin, {})).statusCode).toBe(400);
  });
});
