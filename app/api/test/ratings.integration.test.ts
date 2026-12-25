import { describe, it, expect, beforeAll, afterAll } from 'vitest';
import { createWorld, type Driver, type User } from './helpers/world';

const url = process.env.DATABASE_URL;

describe.skipIf(!url)('trip ratings (integration)', () => {
  let w: Awaited<ReturnType<typeof createWorld>>;
  let rider1: User;
  let rider2: User;
  let stranger: User;
  let driver: Driver;
  let trip1 = '';
  let trip2 = '';

  const rate = (token: string, id: string, body: object) => w.call('POST', `/trips/${id}/rating`, token, body);

  beforeAll(async () => {
    w = await createWorld();
    rider1 = await w.register('مسافر یک');
    rider2 = await w.register('مسافر دو');
    stranger = await w.register('غریبه');
    driver = await w.makeDriver('راننده', { online: true });
    trip1 = (await w.requestTrip(rider1)).id;
    trip2 = (await w.requestTrip(rider2)).id;
  }, 60000);
  afterAll(async () => w.close());

  it('cannot rate a trip that has not finished', async () => {
    const r = await rate(rider1.token, trip1, { stars: 5 });
    expect(r.statusCode).toBe(409);
    expect(r.json().error).toBe('trip_not_completed');
  });

  it('strangers and bad input are refused', async () => {
    await w.runTrip(trip1, driver);
    expect((await w.call('POST', `/trips/${trip1}/rating`, undefined, { stars: 5 })).statusCode).toBe(401);
    expect((await rate(stranger.token, trip1, { stars: 5 })).statusCode).toBe(404);
    expect((await rate(rider2.token, trip1, { stars: 5 })).statusCode).toBe(404);
    for (const stars of [0, 6, 3.5, 'five']) expect((await rate(rider1.token, trip1, { stars })).statusCode).toBe(400);
    expect((await rate(rider1.token, trip1, { stars: 4, comment: 'x'.repeat(301) })).statusCode).toBe(400);
  });

  it('the passenger rates the driver once; the driver rates the passenger', async () => {
    const before = await w.call('GET', `/trips/${trip1}/rating`, rider1.token);
    expect(before.json()).toMatchObject({ role: 'PASSENGER', canRate: true, mine: null });

    const r = await rate(rider1.token, trip1, { stars: 5, comment: 'عالی بود' });
    expect(r.statusCode).toBe(201);
    expect(r.json()).toMatchObject({ role: 'PASSENGER', stars: 5, comment: 'عالی بود' });
    const again = await rate(rider1.token, trip1, { stars: 1 });
    expect(again.statusCode).toBe(409);
    expect(again.json().error).toBe('already_rated');

    const after = await w.call('GET', `/trips/${trip1}/rating`, rider1.token);
    expect(after.json()).toMatchObject({ canRate: false, mine: { stars: 5, comment: 'عالی بود' } });

    const d = await rate(driver.token, trip1, { stars: 4 });
    expect(d.statusCode).toBe(201);
    expect(d.json().role).toBe('DRIVER');
    // each side only ever sees its own rating
    expect((await w.call('GET', `/trips/${trip1}/rating`, driver.token)).json().mine.stars).toBe(4);
  });

  it('the driver sees the average of the passengers\' ratings and the number of finished trips', async () => {
    const s = await w.call('GET', '/drivers/me/stats', driver.token);
    expect(s.statusCode).toBe(200);
    expect(s.json()).toEqual({ ratingAverage: 5, ratingCount: 1, tripsCompleted: 1 });
    expect((await w.call('GET', '/drivers/me/stats', rider1.token)).statusCode).toBe(404);

    await w.runTrip(trip2, driver);
    expect((await rate(rider2.token, trip2, { stars: 4 })).statusCode).toBe(201);
    expect((await w.call('GET', '/drivers/me/stats', driver.token)).json()).toEqual({ ratingAverage: 4.5, ratingCount: 2, tripsCompleted: 2 });
  });

  it('the rating window closes after 48 hours', async () => {
    const t3 = (await w.requestTrip(rider1)).id;
    await w.runTrip(t3, driver);
    await w.pool.query(`UPDATE trips SET completed_at = now() - interval '49 hours' WHERE id = $1`, [t3]);
    const r = await rate(rider1.token, t3, { stars: 5 });
    expect(r.statusCode).toBe(409);
    expect(r.json().error).toBe('rating_closed');
    expect((await w.call('GET', `/trips/${t3}/rating`, rider1.token)).json().canRate).toBe(false);
  });
});
