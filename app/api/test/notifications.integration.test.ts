import { describe, it, expect, beforeAll, afterAll } from 'vitest';
import { createWorld, type Driver, type User } from './helpers/world';

const url = process.env.DATABASE_URL;
type Item = { id: string; kind: string; title: string; body: string | null; readAt: string | null };

describe.skipIf(!url)('notifications (integration)', () => {
  let w: Awaited<ReturnType<typeof createWorld>>;
  let rider: User;
  let other: User;
  let driver: Driver;

  const inbox = async (token: string, qs = '') => (await w.call('GET', `/notifications${qs}`, token)).json() as { items: Item[]; unread: number };
  const kinds = (i: { items: Item[] }) => i.items.map((n) => n.kind).sort();

  beforeAll(async () => {
    w = await createWorld();
    rider = await w.register('مسافر');
    other = await w.register('غریبه');
    driver = await w.makeDriver('راننده', { online: true });
  }, 60000);
  afterAll(async () => w.close());

  it('needs a login, and a new user has an empty inbox', async () => {
    expect((await w.call('GET', '/notifications')).statusCode).toBe(401);
    expect(await inbox(rider.token)).toEqual({ items: [], unread: 0 });
  });

  it('an offer notifies the driver, not the passenger', async () => {
    const { id } = await w.requestTrip(rider);
    expect((await inbox(rider.token)).items).toHaveLength(0);
    expect((await w.call('POST', `/trips/${id}/assign`, w.manager.token, { driverId: driver.driverId })).statusCode).toBe(200);
    const d = await inbox(driver.token);
    expect(kinds(d)).toEqual(['OFFER']);
    expect(d.unread).toBe(1);
    expect(d.items[0].body).toContain('میدان');
    expect((await inbox(rider.token)).items).toHaveLength(0);
    expect((await w.call('POST', `/trips/${id}/reject`, driver.token, {})).statusCode).toBe(200);
    expect((await w.call('POST', `/trips/${id}/cancel`, rider.token, {})).statusCode).toBe(200);
    expect((await inbox(rider.token)).items).toHaveLength(0); // the passenger's own cancel is not news to them
  });

  it('accept, arrive and complete notify the passenger', async () => {
    const { id } = await w.requestTrip(rider);
    await w.runTrip(id, driver);
    expect(kinds(await inbox(rider.token))).toEqual(['TRIP_ACCEPTED', 'TRIP_ARRIVED', 'TRIP_COMPLETED']);
    expect(kinds(await inbox(driver.token))).toEqual(['OFFER', 'OFFER']);
  });

  it('a manager cancel notifies both sides with the reason', async () => {
    const { id } = await w.requestTrip(rider);
    await w.call('POST', `/trips/${id}/assign`, w.manager.token, { driverId: driver.driverId });
    expect((await w.call('POST', `/trips/${id}/cancel`, w.manager.token, { reason: 'دلیل آزمایشی' })).statusCode).toBe(200);
    const r = (await inbox(rider.token)).items.find((n) => n.kind === 'TRIP_CANCELLED')!;
    expect(r.title).toBe('سفر توسط مدیر لغو شد');
    expect(r.body).toBe('دلیل آزمایشی');
    expect((await inbox(driver.token)).items.some((n) => n.title === 'سفر توسط مدیر لغو شد')).toBe(true);
  });

  it('a passenger cancel notifies the driver only', async () => {
    const before = (await inbox(rider.token)).items.length;
    const { id } = await w.requestTrip(rider);
    await w.call('POST', `/trips/${id}/assign`, w.manager.token, { driverId: driver.driverId });
    expect((await w.call('POST', `/trips/${id}/cancel`, rider.token, {})).statusCode).toBe(200);
    expect((await inbox(driver.token)).items.some((n) => n.title === 'مسافر سفر را لغو کرد')).toBe(true);
    expect((await inbox(rider.token)).items).toHaveLength(before);
  });

  it('an expired offer notifies the driver', async () => {
    const { id } = await w.requestTrip(rider);
    await w.call('POST', `/trips/${id}/assign`, w.manager.token, { driverId: driver.driverId });
    await w.pool.query(`UPDATE trips SET assignment_expires_at = now() - interval '1 second' WHERE id = $1`, [id]);
    await w.call('POST', `/trips/${id}/accept`, driver.token, {});
    expect((await inbox(driver.token)).items.some((n) => n.kind === 'OFFER_EXPIRED')).toBe(true);
    expect((await w.call('POST', `/trips/${id}/cancel`, rider.token, {})).statusCode).toBe(200);
  });

  it('reading: one, all, filter; other people get 404', async () => {
    const all = await inbox(driver.token);
    expect(all.unread).toBe(all.items.length);
    const first = all.items[0];
    expect((await w.call('POST', `/notifications/${first.id}/read`, other.token, {})).statusCode).toBe(404);
    expect((await w.call('POST', `/notifications/${first.id}/read`, rider.token, {})).statusCode).toBe(404);
    const done = await w.call('POST', `/notifications/${first.id}/read`, driver.token, {});
    expect(done.statusCode).toBe(200);
    expect(done.json().readAt).not.toBeNull();
    const after = await inbox(driver.token);
    expect(after.unread).toBe(all.unread - 1);
    expect((await inbox(driver.token, '?unread=1')).items).toHaveLength(after.unread);
    expect((await inbox(driver.token, '?limit=2')).items).toHaveLength(2);
    expect((await w.call('GET', '/notifications?limit=0', driver.token)).statusCode).toBe(400);

    const bulk = await w.call('POST', '/notifications/read-all', driver.token, {});
    expect(bulk.json().updated).toBe(after.unread);
    expect(await inbox(driver.token, '?unread=1')).toMatchObject({ items: [], unread: 0 });
    expect((await inbox(rider.token)).unread).toBeGreaterThan(0); // somebody else's read-all did not touch the passenger
  });
});
