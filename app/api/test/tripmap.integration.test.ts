import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { createWorld } from './helpers/world';

const url = process.env.DATABASE_URL;

describe.skipIf(!url)("the driver's trip map (integration)", () => {
  let w: Awaited<ReturnType<typeof createWorld>>;
  beforeAll(async () => {
    w = await createWorld();
  }, 60000);
  afterAll(async () => w.close());

  it('gives the pickup road only while the driver is on the way, and only to the trip’s driver, passenger or a manager', async () => {
    const rider = await w.register('مسافر نقشه');
    const d = await w.makeDriver('راننده نقشه', { online: true });
    const other = await w.makeDriver('راننده دیگر', { online: true });
    const { id } = await w.requestTrip(rider);
    expect((await w.call('POST', `/trips/${id}/assign`, w.manager.token, { driverId: d.driverId })).statusCode).toBe(200);
    const map = async (token?: string) => w.call('GET', `/trips/${id}/map`, token);

    // the driver's own view of the offer: who the passenger is and how the price is made up
    const offer = (await w.call('GET', '/drivers/me/trips/current', d.token)).json().trip;
    expect(offer.id).toBe(id);
    expect(offer.passenger).toEqual({ fullName: 'مسافر نقشه', ratingAverage: null, ratingCount: 0 });
    expect(Array.isArray(offer.fareComponents)).toBe(true);
    expect(offer.fareComponents.length).toBeGreaterThan(0);
    expect(typeof offer.assignedAt).toBe('string');
    expect(typeof offer.offerExpiresAt).toBe('string');

    // no known position yet: only the trip road
    let r = await map(d.token);
    expect(r.statusCode).toBe(200);
    let m = r.json();
    expect(m.driverLocation).toBeNull();
    expect(m.pickup).toBeNull();
    expect(m.origin).toMatchObject({ title: 'میدان', lat: 29.65, lng: 52.55 });
    expect(m.destination).toMatchObject({ title: 'فرودگاه', lat: 29.54, lng: 52.59 });
    expect(m.trip.source).toBe('STRAIGHT_LINE'); // no router in tests
    expect(m.trip.coordinates[0]).toEqual([52.55, 29.65]);
    expect(m.trip.coordinates[m.trip.coordinates.length - 1]).toEqual([52.59, 29.54]);

    // with a fresh position: the road to the pickup too
    expect((await w.call('POST', '/drivers/me/location', d.token, { lat: 29.6, lng: 52.5 })).statusCode).toBe(200);
    m = (await map(d.token)).json();
    expect(m.driverLocation).toMatchObject({ lat: 29.6, lng: 52.5 });
    expect(m.pickup.coordinates[0]).toEqual([52.5, 29.6]);
    expect(m.pickup.coordinates[m.pickup.coordinates.length - 1]).toEqual([52.55, 29.65]);
    expect(m.pickup.distanceMeters).toBeGreaterThan(0);
    expect(m.pickup.durationMinutes).toBeGreaterThanOrEqual(1);

    // who may look
    expect((await map(other.token)).statusCode).toBe(404);
    // the passenger sees the trip road, but the driver only once the driver has accepted
    const before = (await map(rider.token)).json();
    expect(before.driverLocation).toBeNull();
    expect(before.pickup).toBeNull();
    expect(before.trip.coordinates).toHaveLength(2);
    const stranger = await w.register('مسافر غریبه');
    expect((await map(stranger.token)).statusCode).toBe(404);
    expect((await map(w.manager.token)).statusCode).toBe(200);
    expect((await map(w.admin)).statusCode).toBe(200);
    expect((await map()).statusCode).toBe(401);
    expect((await w.call('GET', '/trips/not-an-id/map', d.token)).statusCode).toBe(400);

    // accepted: still on the way. arrived and started: no pickup road any more
    await w.call('POST', `/trips/${id}/accept`, d.token, {});
    expect((await map(d.token)).json().pickup).not.toBeNull();
    const after = (await map(rider.token)).json(); // now the passenger sees the driver coming
    expect(after.driverLocation).toMatchObject({ lat: 29.6, lng: 52.5 });
    expect(after.pickup).not.toBeNull();
    await w.call('POST', `/trips/${id}/arrive`, d.token, {});
    expect((await map(d.token)).json().pickup).toBeNull();
    await w.call('POST', `/trips/${id}/start`, d.token, {});
    m = (await map(d.token)).json();
    expect(m.pickup).toBeNull();
    expect(m.trip.coordinates).toHaveLength(2);
    expect(m.traveled).toBeNull(); // nothing recorded yet

    // what has been driven: the recorded GPS track, with its length
    for (const [lng, lat, seg] of [[52.55, 29.65, 0], [52.56, 29.64, 1500], [52.57, 29.62, 2500]]) {
      await w.pool.query(`INSERT INTO trip_track_points (trip_id, location, recorded_at, segment_m) VALUES ($1, ST_SetSRID(ST_MakePoint($2, $3), 4326), now(), $4)`, [id, lng, lat, seg]);
    }
    for (const token of [d.token, rider.token, w.manager.token]) {
      const t = (await map(token)).json().traveled;
      expect(t.distanceMeters).toBe(4000);
      expect(t.coordinates).toEqual([[52.55, 29.65], [52.56, 29.64], [52.57, 29.62]]);
    }
  });
});
