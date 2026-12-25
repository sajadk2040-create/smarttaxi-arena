import { describe, it, expect, beforeAll, afterAll } from 'vitest';
import { suspendExpiredDrivers } from '../src/modules/drivers/autoSuspend';
import { createWorld, type Driver, type User } from './helpers/world';
import { reviewDoc, uploadDoc } from './helpers/docs';

const url = process.env.DATABASE_URL;

describe.skipIf(!url)('auto-suspend (integration)', () => {
  let w: Awaited<ReturnType<typeof createWorld>>;
  let rider: User;

  const row = async (d: Driver) => (await w.pool.query('SELECT status, is_online, reject_reason FROM drivers WHERE id = $1', [d.driverId])).rows[0] as { status: string; is_online: boolean; reject_reason: string | null };
  const driverRoles = async (d: Driver) =>
    (await w.pool.query(`SELECT count(*)::int AS n FROM user_roles ur JOIN roles r ON r.id = ur.role_id WHERE ur.user_id = $1 AND ur.status = 'ACTIVE' AND r.code = 'DRIVER'`, [d.id])).rows[0].n as number;
  const inbox = async (token: string) => (await w.call('GET', '/notifications', token)).json() as { items: { kind: string; title: string; body: string | null }[] };
  const expire = (sql: string, id: string) => w.pool.query(sql, [id]);

  beforeAll(async () => {
    w = await createWorld();
    rider = await w.register('مسافر');
  }, 60000);
  afterAll(async () => w.close());

  it('a rejected photo suspends an approved driver until it is fixed', async () => {
    const d = await w.makeDriver('راننده الف', { online: true });
    expect(await driverRoles(d)).toBe(1);
    const rv = await reviewDoc(w.app, w.admin, d.driverId, 'INSURANCE', 'REJECT', 'ناخوانا');
    expect(rv.statusCode).toBe(200);
    expect(rv.json()).toMatchObject({ status: 'REJECTED', driverSuspended: true });
    expect(await row(d)).toMatchObject({ status: 'SUSPENDED', is_online: false });
    expect((await row(d)).reject_reason).toContain('ناخوانا');
    expect(await driverRoles(d)).toBe(0);
    expect((await w.pool.query('SELECT is_active FROM vehicles WHERE id = $1', [d.vehicleId])).rows[0].is_active).toBe(false);
    const n = (await inbox(d.token)).items.find((i) => i.kind === 'DRIVER_SUSPENDED')!;
    expect(n.body).toContain('بیمه');

    // not reinstated until every photo is approved again
    expect((await w.call('POST', `/drivers/${d.driverId}/approve`, w.admin, {})).json().error).toBe('documents_not_approved');
    expect((await uploadDoc(w.app, d.token, 'INSURANCE')).statusCode).toBe(200);
    expect((await reviewDoc(w.app, w.admin, d.driverId, 'INSURANCE')).statusCode).toBe(200);
    expect((await w.call('POST', `/drivers/${d.driverId}/approve`, w.admin, {})).statusCode).toBe(200);
    expect(await driverRoles(d)).toBe(1);
  });

  it('rejecting the photo of a driver who is not approved yet changes nothing', async () => {
    const p = await w.makeDriver('راننده ب', { approve: false });
    expect((await uploadDoc(w.app, p.token, 'LICENSE')).statusCode).toBe(200);
    const rv = await reviewDoc(w.app, w.admin, p.driverId, 'LICENSE', 'REJECT', 'ناخوانا');
    expect(rv.json().driverSuspended).toBe(false);
    expect((await row(p)).status).toBe('PENDING');
  });

  it('approving a photo suspends nobody', async () => {
    const d = await w.makeDriver('راننده پ');
    const rv = await reviewDoc(w.app, w.admin, d.driverId, 'LICENSE');
    expect(rv.json().driverSuspended).toBe(false);
    expect((await row(d)).status).toBe('APPROVED');
  });

  it('an expired licence suspends the driver', async () => {
    const d = await w.makeDriver('راننده ت', { online: true });
    await expire(`UPDATE drivers SET license_expires_on = '2020-01-01' WHERE id = $1`, d.driverId);
    expect(await suspendExpiredDrivers(w.pool)).toEqual({ suspended: 1 });
    expect(await row(d)).toMatchObject({ status: 'SUSPENDED', is_online: false, reject_reason: 'گواهینامه منقضی شد' });
    expect(await driverRoles(d)).toBe(0);
    expect((await inbox(d.token)).items.some((i) => i.kind === 'DRIVER_SUSPENDED')).toBe(true);
  });

  it('an expired insurance or vehicle card on the active vehicle suspends the driver', async () => {
    const a = await w.makeDriver('راننده ث');
    const b = await w.makeDriver('راننده ج');
    await expire(`UPDATE vehicles SET insurance_expires_on = '2020-01-01' WHERE id = $1`, a.vehicleId);
    await expire(`UPDATE vehicles SET card_expires_on = '2020-01-01' WHERE id = $1`, b.vehicleId);
    expect(await suspendExpiredDrivers(w.pool)).toEqual({ suspended: 2 });
    expect((await row(a)).reject_reason).toBe('بیمهٔ خودرو منقضی شد');
    expect((await row(b)).reject_reason).toBe('کارت خودرو منقضی شد');
  });

  it('an expired vehicle that is not the active one does not matter', async () => {
    const d = await w.makeDriver('راننده چ', { activate: false });
    await expire(`UPDATE vehicles SET insurance_expires_on = '2020-01-01' WHERE id = $1`, d.vehicleId);
    expect(await suspendExpiredDrivers(w.pool)).toEqual({ suspended: 0 });
    expect((await row(d)).status).toBe('APPROVED');
  });

  it('waits while the driver has a trip in progress', async () => {
    const d = await w.makeDriver('راننده ح', { online: true });
    const { id } = await w.requestTrip(rider);
    expect((await w.call('POST', `/trips/${id}/assign`, w.manager.token, { driverId: d.driverId })).statusCode).toBe(200);
    await expire(`UPDATE drivers SET license_expires_on = '2020-01-01' WHERE id = $1`, d.driverId);
    expect(await suspendExpiredDrivers(w.pool)).toEqual({ suspended: 0 });
    expect((await row(d)).status).toBe('APPROVED');
    expect((await w.call('POST', `/trips/${id}/cancel`, rider.token, {})).statusCode).toBe(200);
    expect(await suspendExpiredDrivers(w.pool)).toEqual({ suspended: 1 });
    expect((await row(d)).status).toBe('SUSPENDED');
  });

  it('leaves drivers with valid papers alone', async () => {
    const d = await w.makeDriver('راننده خ');
    expect(await suspendExpiredDrivers(w.pool)).toEqual({ suspended: 0 });
    expect((await row(d)).status).toBe('APPROVED');
  });
});
