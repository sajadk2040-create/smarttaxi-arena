import { DOC_KINDS, reviewDoc, uploadDoc } from './helpers/docs';
import { describe, it, expect, beforeAll, afterAll } from 'vitest';
import { buildApp } from '../src/app.js';
import { upsertAdmin } from '../src/modules/core/auth.js';
import { createTempDb } from './helpers/tempdb.js';

const url = process.env.DATABASE_URL;
const FUTURE = '2099-12-31';
const PAST = '2000-01-01';

describe.skipIf(!url)('drivers and vehicles (integration)', () => {
  let tmp: Awaited<ReturnType<typeof createTempDb>>;
  let app: ReturnType<typeof buildApp>;
  let admin = '';
  let regionA = '';
  const users: Record<string, { token: string; id: string }> = {};

  const call = (method: 'GET' | 'POST' | 'DELETE', path: string, token?: string, payload?: object) =>
    app.inject({ method, url: path, payload, headers: token ? { authorization: `Bearer ${token}` } : {} });

  const register = async (key: string, n: number) => {
    const r = await call('POST', '/auth/register', undefined, { fullName: `کاربر ${key}`, mobile: `0913000010${n}`, password: 'long-password-12' });
    users[key] = { token: r.json().token, id: r.json().user.id };
  };
  const car = (plate: string, over: object = {}) => ({
    plate, brand: 'پژو', model: '206', cardExpiresOn: FUTURE, insuranceExpiresOn: FUTURE, ...over,
  });
  const apply = (key: string, over: object = {}) =>
    call('POST', '/drivers/apply', users[key].token, { licenseNumber: 'LIC-12345', licenseExpiresOn: FUTURE, ...over });
  const driverId = async (key: string) => (await call('GET', '/drivers/me', users[key].token)).json().id as string;
  const roleActive = async (key: string) =>
    Number(
      (
        await tmp.pool.query(
          `SELECT count(*) AS n FROM user_roles ur JOIN roles r ON r.id = ur.role_id
            WHERE ur.user_id = $1 AND r.code = 'DRIVER' AND ur.status = 'ACTIVE'`,
          [users[key].id],
        )
      ).rows[0].n,
    );

  beforeAll(async () => {
    tmp = await createTempDb();
    app = buildApp({ checkDb: async () => true, pool: tmp.pool });
    await app.ready();
    await upsertAdmin(tmp.pool, { fullName: 'مدیر', mobile: '09130000001', password: 'admin-long-password' });
    admin = (await call('POST', '/auth/login', undefined, { mobile: '09130000001', password: 'admin-long-password' })).json().token;
    for (const [i, k] of ['d1', 'd2', 'd3', 'manager'].entries()) await register(k, i);
    regionA = (await call('POST', '/regions', admin, { code: 'AREA_A', name: 'منطقه الف' })).json().id;
    expect((await call('POST', `/regions/${regionA}/managers`, admin, { userId: users.manager.id })).statusCode).toBe(201);
  }, 30000);

  afterAll(async () => {
    await app.close();
    await tmp.drop();
  });

  it('apply: validates input, rejects expired license and unknown region, blocks duplicates', async () => {
    expect((await call('POST', '/drivers/apply', undefined, {})).statusCode).toBe(401);
    expect((await apply('d1', { licenseNumber: 'x' })).statusCode).toBe(400);
    expect((await apply('d1', { licenseExpiresOn: '2030-02-30' })).statusCode).toBe(400);
    expect((await apply('d1', { licenseExpiresOn: PAST })).json().error).toBe('license_expired');
    expect((await apply('d1', { regionId: '00000000-0000-4000-8000-000000000000' })).json().error).toBe('region_invalid');

    const ok = await apply('d1');
    expect(ok.statusCode).toBe(201);
    expect(ok.json().status).toBe('PENDING');
    expect(ok.json().regionId).toBeNull();
    expect((await apply('d1')).statusCode).toBe(409);
    expect((await call('GET', '/drivers/me', users.d2.token)).statusCode).toBe(404);
    const regions = await call('GET', '/drivers/regions', users.d2.token);
    expect(regions.statusCode).toBe(200);
    expect(regions.json().items.map((r: { id: string }) => r.id)).toEqual([regionA]);
    expect((await call('GET', '/drivers/regions')).statusCode).toBe(401);
  });

  it('vehicles: expired documents, duplicate plates, activation needs an approved driver', async () => {
    const t = users.d1.token;
    expect((await call('POST', '/drivers/me/vehicles', t, car('11 ب 111', { insuranceExpiresOn: PAST }))).json().error).toBe('document_expired');
    const a = await call('POST', '/drivers/me/vehicles', t, car('  11 ب 111 '));
    expect(a.statusCode).toBe(201);
    expect(a.json().plate).toBe('11 ب 111');
    expect(a.json().isActive).toBe(false);
    expect((await call('POST', '/drivers/me/vehicles', t, car('11 ب 111'))).json().error).toBe('plate_taken');
    expect((await call('POST', `/drivers/me/vehicles/${a.json().id}/activate`, t)).json().error).toBe('driver_not_approved');
  });

  it('review: only a global grant can approve a free driver; approval grants the DRIVER role', async () => {
    const id = await driverId('d1');
    expect((await call('POST', `/drivers/${id}/approve`, users.d1.token)).statusCode).toBe(403);
    expect((await call('POST', `/drivers/${id}/approve`, users.manager.token)).statusCode).toBe(403);
    expect((await call('GET', `/drivers/${id}`, users.manager.token)).statusCode).toBe(403);

    expect(await roleActive('d1')).toBe(0);
    // s022: approval needs all three document photos approved
    const none = await call('POST', `/drivers/${id}/approve`, admin);
    expect(none.statusCode).toBe(409);
    expect(none.json().error).toBe('documents_not_approved');
    for (const k of DOC_KINDS) expect((await uploadDoc(app, users.d1.token, k)).statusCode).toBe(200);
    expect((await call('POST', `/drivers/${id}/approve`, admin)).json().error).toBe('documents_not_approved'); // uploaded but pending
    expect((await reviewDoc(app, admin, id, 'LICENSE')).statusCode).toBe(200);
    expect((await reviewDoc(app, admin, id, 'VEHICLE_CARD')).statusCode).toBe(200);
    expect((await reviewDoc(app, admin, id, 'INSURANCE', 'REJECT', 'تصویر ناخوانا')).statusCode).toBe(200);
    expect((await call('POST', `/drivers/${id}/approve`, admin)).json().error).toBe('documents_not_approved'); // one rejected
    expect((await uploadDoc(app, users.d1.token, 'INSURANCE')).statusCode).toBe(200); // re-upload starts over
    expect((await reviewDoc(app, admin, id, 'INSURANCE')).statusCode).toBe(200);
    const ok = await call('POST', `/drivers/${id}/approve`, admin);
    expect(ok.statusCode).toBe(200);
    expect(ok.json().status).toBe('APPROVED');
    expect(await roleActive('d1')).toBe(1);
    expect((await call('POST', `/drivers/${id}/approve`, admin)).json().error).toBe('invalid_transition');
    expect((await call('POST', `/drivers/${id}/reject`, admin, { reason: 'دلیل کافی' })).statusCode).toBe(409);
  });

  it('a driver has several vehicles but only one is active at a time', async () => {
    const t = users.d1.token;
    const list = (await call('GET', '/drivers/me', t)).json().vehicles as { id: string }[];
    const a = list[0].id;
    const b = (await call('POST', '/drivers/me/vehicles', t, car('22 ج 222'))).json().id as string;

    expect((await call('POST', `/drivers/me/vehicles/${a}/activate`, t)).json().isActive).toBe(true);
    expect((await call('POST', `/drivers/me/vehicles/${b}/activate`, t)).json().isActive).toBe(true);
    const now = (await call('GET', '/drivers/me', t)).json().vehicles as { id: string; isActive: boolean }[];
    expect(now.filter((v) => v.isActive).map((v) => v.id)).toEqual([b]);

    // someone else's vehicle is not found
    expect((await call('POST', `/drivers/me/vehicles/${a}/activate`, users.d2.token)).statusCode).toBe(404);

    // the database itself refuses two active vehicles
    await expect(tmp.pool.query('UPDATE vehicles SET is_active = true WHERE id = $1', [a])).rejects.toThrow();
  });

  it('archiving frees the plate; an archived vehicle is gone for the driver', async () => {
    const t = users.d1.token;
    const vs = (await call('GET', '/drivers/me', t)).json().vehicles as { id: string; plate: string }[];
    const a = vs.find((v) => v.plate === '11 ب 111')!;
    expect((await call('DELETE', `/drivers/me/vehicles/${a.id}`, t)).statusCode).toBe(204);
    expect((await call('DELETE', `/drivers/me/vehicles/${a.id}`, t)).statusCode).toBe(404);
    expect((await call('POST', '/drivers/me/vehicles', t, car('11 ب 111'))).statusCode).toBe(201);
  });

  it('regional driver: the region manager sees and approves only their region', async () => {
    expect((await apply('d2', { regionId: regionA })).statusCode).toBe(201);
    const d2 = await driverId('d2');

    const list = (await call('GET', '/drivers', users.manager.token)).json().items as { id: string }[];
    expect(list.map((d) => d.id)).toEqual([d2]); // the free driver d1 is not visible
    expect((await call('GET', '/drivers', users.d3.token)).statusCode).toBe(403);
    expect((await call('GET', '/drivers?status=PENDING', admin)).json().items.length).toBe(1);

    // the region manager reviews the documents too (same scope rule as approval)
    for (const k of DOC_KINDS) {
      expect((await uploadDoc(app, users.d2.token, k)).statusCode).toBe(200);
      expect((await reviewDoc(app, users.manager.token, d2, k)).statusCode).toBe(200);
    }
    expect((await call('POST', `/drivers/${d2}/approve`, users.manager.token)).json().status).toBe('APPROVED');
  });

  it('suspend needs a reason, frees the active vehicle and revokes the role; re-approval restores', async () => {
    const id = await driverId('d1');
    expect((await call('POST', `/drivers/${id}/suspend`, admin, {})).statusCode).toBe(400);
    const s = await call('POST', `/drivers/${id}/suspend`, admin, { reason: 'شکایت مکرر' });
    expect(s.json().status).toBe('SUSPENDED');
    expect(await roleActive('d1')).toBe(0);
    const vs = (await call('GET', '/drivers/me', users.d1.token)).json().vehicles as { isActive: boolean; id: string }[];
    expect(vs.some((v) => v.isActive)).toBe(false);
    expect((await call('POST', `/drivers/me/vehicles/${vs[0].id}/activate`, users.d1.token)).json().error).toBe('driver_not_approved');

    expect((await call('POST', `/drivers/${id}/approve`, admin)).json().status).toBe('APPROVED');
    expect(await roleActive('d1')).toBe(1);
  });

  it('rejected driver can re-apply; at most 5 vehicles', async () => {
    expect((await apply('d3')).statusCode).toBe(201);
    const id = await driverId('d3');
    expect((await call('POST', `/drivers/${id}/reject`, admin, { reason: 'مدارک ناخوانا' })).json().status).toBe('REJECTED');
    expect((await call('POST', '/drivers/me/vehicles', users.d3.token, car('33 د 333'))).statusCode).toBe(403);

    const again = await apply('d3', { licenseNumber: 'LIC-99999' });
    expect(again.statusCode).toBe(201);
    expect(again.json().status).toBe('PENDING');
    expect(again.json().rejectReason).toBeNull();

    for (let i = 0; i < 5; i++) {
      expect((await call('POST', '/drivers/me/vehicles', users.d3.token, car(`4${i} ه 444`))).statusCode).toBe(201);
    }
    expect((await call('POST', '/drivers/me/vehicles', users.d3.token, car('49 ه 444'))).json().error).toBe('vehicle_limit');
  });

  it('audits the reviews', async () => {
    const r = await tmp.pool.query(`SELECT action FROM audit_logs WHERE module = 'drivers' ORDER BY created_at`);
    const actions = r.rows.map((x) => x.action as string);
    expect(actions).toEqual(expect.arrayContaining(['driver.apply', 'driver.approve', 'driver.suspend', 'driver.reject', 'vehicle.add', 'vehicle.activate', 'vehicle.archive']));
  });
});
