import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { createWorld, type Driver, type User } from './helpers/world';

const url = process.env.DATABASE_URL;

describe.skipIf(!url)('arrival times counting the parcels ahead (integration)', () => {
  let w: Awaited<ReturnType<typeof createWorld>>;
  let d: Driver;
  let s1: User;
  let s2: User;
  let other: User;
  let A = '';
  let B = '';
  let tokenB = '';
  const eta = (id: string, token: string) => w.call('GET', `/trips/${id}/eta`, token);
  const delivery = (n: number) => ({ tripType: 'DELIVERY', recipientName: `گیرنده ${n}`, recipientPhone: `0912000000${n}` });

  beforeAll(async () => {
    w = await createWorld();
    d = await w.makeDriver('راننده زمان', { online: true });
    s1 = await w.register('فرستنده اول');
    s2 = await w.register('فرستنده دوم');
    other = await w.register('بیگانه');
    expect((await w.call('PUT', `/dispatch/settings/${w.regionId}`, w.manager.token, { maxBatchTrips: 3 })).statusCode).toBe(200);
    const a = await w.requestTrip(s1, delivery(1));
    const b = await w.requestTrip(s2, delivery(2));
    A = a.id;
    B = b.id;
    tokenB = b.res.json().recipientToken as string;
  }, 60000);
  afterAll(async () => w.close());

  it('a trip nobody has taken has no round', async () => {
    expect((await eta(A, s1.token)).json()).toEqual({ inRound: false });
    for (const [id, driverTrip] of [[A, true], [B, true]] as const) {
      expect((await w.call('POST', `/trips/${id}/assign`, w.manager.token, { driverId: d.driverId })).statusCode).toBe(200);
      expect(driverTrip).toBe(true);
      // still only an offer: not in the round yet
      expect((await eta(id, id === A ? s1.token : s2.token)).json()).toEqual({ inRound: false });
      await w.call('POST', `/trips/${id}/accept`, d.token, {});
    }
  });

  it('without a position of the driver there are no times, but the order is known', async () => {
    const e = (await eta(B, s2.token)).json();
    expect(e).toMatchObject({ inRound: true, located: false, position: 2, parcels: 2, pickup: { done: false, etaMinutes: null }, dropoff: { etaMinutes: null } });
    expect(e.ahead.map((a: { mine: boolean }) => a.mine)).toEqual([false, true]);
  });

  it('the second sender is told the time to the first pickup, the hand-over and their own pickup; the first is told less', async () => {
    expect((await w.call('POST', '/drivers/me/location', d.token, { lat: 29.6, lng: 52.5 })).statusCode).toBe(200);
    const second = (await eta(B, s2.token)).json();
    expect(second).toMatchObject({ inRound: true, located: true, approximate: true, position: 2, parcels: 2 }); // no router in tests: straight lines
    expect(second.ahead).toHaveLength(2);
    expect(second.ahead[0]).toMatchObject({ kind: 'PICKUP', mine: false, serviceMinutes: 3 });
    expect(second.ahead[1]).toMatchObject({ kind: 'PICKUP', mine: true });
    expect(second.ahead[1].etaMinutes).toBe(second.pickup.etaMinutes);
    expect(second.pickup.etaMinutes).toBeGreaterThan(second.ahead[0].etaMinutes + 2); // after the first pickup and its 3 minutes
    expect(second.dropoff.etaMinutes).toBeGreaterThan(second.pickup.etaMinutes);

    const first = (await eta(A, s1.token)).json();
    expect(first.ahead).toHaveLength(1);
    expect(first.pickup.etaMinutes).toBe(second.ahead[0].etaMinutes);
    expect(first.dropoff.etaMinutes).toBeLessThan(second.dropoff.etaMinutes); // delivered first
  });

  it('only the trip’s sender, its driver or a manager may ask; the address of the other parcel is never given', async () => {
    expect((await eta(B, other.token)).statusCode).toBe(404);
    expect((await eta(B, s1.token)).statusCode).toBe(404); // the first sender cannot read the second one's times
    expect((await eta(B, d.token)).statusCode).toBe(200);
    expect((await eta(B, w.manager.token)).statusCode).toBe(200);
    expect((await w.call('GET', '/trips/not-an-id/eta', s2.token)).statusCode).toBe(400);
    expect(JSON.stringify((await eta(B, s2.token)).json())).not.toContain('مبدأ'); // the stops ahead carry no place names
  });

  it('the recipient page says how long and how many stops come first; the driver sees a time on every stop', async () => {
    const page = (await w.app.inject({ method: 'GET', url: `/public/track/${tokenB}` })).json();
    expect(page.stopsBefore).toBe(3); // pickup of the first parcel, own pickup, drop-off of the first parcel
    const mine = (await eta(B, s2.token)).json();
    expect(page.etaMinutes).toBe(mine.dropoff.etaMinutes);
    expect(page.etaApproximate).toBe(true);

    const plan = (await w.call('GET', '/drivers/me/plan', d.token)).json();
    expect(plan.located).toBe(true);
    expect(plan.stops).toHaveLength(4);
    for (const s of plan.stops) expect(s.etaMinutes).toBeGreaterThanOrEqual(1);
    const times = plan.stops.map((s: { etaMinutes: number }) => s.etaMinutes);
    expect([...times].sort((x: number, y: number) => x - y)).toEqual(times); // later stops take longer
  });
});
