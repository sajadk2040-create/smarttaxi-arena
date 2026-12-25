import { describe, it, expect, beforeAll, afterAll } from 'vitest';
import { releaseScheduled } from '../src/modules/trips/scheduled';
import { createWorld, type Driver, type User } from './helpers/world';

const url = process.env.DATABASE_URL;
type Item = { id: string; kind: string; title: string; body: string | null; repeatCount: number };

describe.skipIf(!url)('manager notifications (integration)', () => {
  let w: Awaited<ReturnType<typeof createWorld>>;
  let rider: User;
  let outsider: User;
  let driver: Driver;

  const attention = async (token: string) => ((await w.call('GET', '/notifications', token)).json().items as Item[]).filter((n) => n.kind === 'MANAGER_ATTENTION');
  const assign = (id: string) => w.call('POST', `/trips/${id}/assign`, w.manager.token, { driverId: driver.driverId });
  const drop = (id: string) => w.call('POST', `/trips/${id}/cancel`, rider.token, {});

  beforeAll(async () => {
    w = await createWorld();
    rider = await w.register('مسافر');
    driver = await w.makeDriver('راننده', { online: true });
    outsider = await w.register('مدیر منطقه دیگر');
    await w.pool.query(
      `INSERT INTO user_roles (user_id, role_id, scope_type, scope_id) SELECT $1, id, 'REGION', gen_random_uuid() FROM roles WHERE code = 'REGION_MANAGER'`,
      [outsider.id],
    );
  }, 60000);
  afterAll(async () => w.close());

  it('a normal trip does not bother the managers', async () => {
    const { id } = await w.requestTrip(rider);
    await w.runTrip(id, driver, 10000);
    expect(await attention(w.manager.token)).toHaveLength(0);
    expect(await attention(w.admin)).toHaveLength(0);
  });

  it('a rejected trip tells the region manager and the admin, nobody else', async () => {
    const { id } = await w.requestTrip(rider);
    expect((await assign(id)).statusCode).toBe(200);
    expect((await w.call('POST', `/trips/${id}/reject`, driver.token, {})).statusCode).toBe(200);
    const m = await attention(w.manager.token);
    expect(m).toHaveLength(1);
    expect(m[0].title).toContain('رد کرد');
    expect(m[0].body).toContain('میدان');
    expect(await attention(w.admin)).toHaveLength(1);
    expect(await attention(outsider.token)).toHaveLength(0); // manager of another region
    expect(await attention(rider.token)).toHaveLength(0);
    expect(await attention(driver.token)).toHaveLength(0);
    expect((await drop(id)).statusCode).toBe(200);
  });

  it('while the manager has not read it, the next events are folded into the same notification', async () => {
    // unanswered offer: a second event for the same manager
    const { id } = await w.requestTrip(rider);
    await assign(id);
    await w.pool.query(`UPDATE trips SET assignment_expires_at = now() - interval '1 second' WHERE id = $1`, [id]);
    await w.call('POST', `/trips/${id}/accept`, driver.token, {});
    let m = await attention(w.manager.token);
    expect(m).toHaveLength(1);
    expect(m[0].repeatCount).toBe(2);
    expect(m[0].title).toContain('2 مورد');
    expect(m[0].body).toContain('آخرین');

    // a booking cancelled by the system: a third
    const b = await w.requestTrip(rider, { scheduledFor: new Date(Date.now() + 120 * 60_000).toISOString() });
    await w.pool.query(`UPDATE trips SET scheduled_for = now() - interval '40 minutes' WHERE id = $1`, [b.id]);
    expect(await releaseScheduled(w.pool)).toEqual({ released: 0, cancelled: 1 });
    m = await attention(w.manager.token);
    expect(m).toHaveLength(1);
    expect(m[0].repeatCount).toBe(3);
    expect(await attention(outsider.token)).toHaveLength(0);
    expect((await drop(id)).statusCode).toBe(200);
  });

  it('after the manager reads it, or after 15 minutes, a new event starts a new notification', async () => {
    const before = await attention(w.manager.token);
    expect((await w.call('POST', `/notifications/${before[0].id}/read`, w.manager.token, {})).statusCode).toBe(200);
    const one = await w.requestTrip(rider, { scheduledFor: new Date(Date.now() + 120 * 60_000).toISOString() });
    await w.pool.query(`UPDATE trips SET scheduled_for = now() - interval '40 minutes' WHERE id = $1`, [one.id]);
    await releaseScheduled(w.pool);
    let m = await attention(w.manager.token);
    expect(m).toHaveLength(2);
    expect(m.filter((n) => n.repeatCount === 1)).toHaveLength(1);
    expect(m.find((n) => n.repeatCount === 1)?.title).toBe('رزرو بدون اجرا لغو شد');

    // the unread one grows old: the next event does not fold into it
    await w.pool.query(`UPDATE notifications SET created_at = now() - interval '16 minutes' WHERE user_id = $1 AND kind = 'MANAGER_ATTENTION'`, [w.manager.id]);
    const two = await w.requestTrip(rider, { scheduledFor: new Date(Date.now() + 120 * 60_000).toISOString() });
    await w.pool.query(`UPDATE trips SET scheduled_for = now() - interval '40 minutes' WHERE id = $1`, [two.id]);
    await releaseScheduled(w.pool);
    m = await attention(w.manager.token);
    expect(m).toHaveLength(3);
  });
});
