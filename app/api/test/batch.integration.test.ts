import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import type { SmsSender } from '../src/modules/core/sms';
import { createWorld, type Driver, type User } from './helpers/world';

const url = process.env.DATABASE_URL;

describe.skipIf(!url)('several deliveries for one driver (integration)', () => {
  const sent: { mobile: string; text: string }[] = [];
  const sms: SmsSender = { send: async (mobile, text) => (sent.push({ mobile, text }), { ok: true }) };
  let w: Awaited<ReturnType<typeof createWorld>>;
  let d: Driver;
  const senders: User[] = [];
  const delivery = (n: number) => ({ tripType: 'DELIVERY', recipientName: `گیرنده ${n}`, recipientPhone: `0912000000${n}` });

  beforeAll(async () => {
    w = await createWorld({ sms });
    d = await w.makeDriver('راننده دسته', { online: true });
    for (let i = 1; i <= 5; i++) senders.push(await w.register(`فرستنده ${i}`));
  }, 60000);
  afterAll(async () => w.close());

  const request = async (sender: User, n: number) => (await w.requestTrip(sender, delivery(n))).id;
  const assign = (id: string, driver = d) => w.call('POST', `/trips/${id}/assign`, w.manager.token, { driverId: driver.driverId });
  const step = (id: string, what: string, body: object = {}) => w.call('POST', `/trips/${id}/${what}`, d.token, body);
  const plan = async () => (await w.call('GET', '/drivers/me/plan', d.token)).json() as { trips: { id: string; status: string }[]; stops: { kind: string; tripId: string; done: boolean; next: boolean }[] };
  const current = async () => (await w.call('GET', '/drivers/me/trips/current', d.token)).json().trip as { id: string; status: string } | null;
  const setBatch = (n: number) => w.call('PUT', `/dispatch/settings/${w.regionId}`, w.manager.token, { maxBatchTrips: n });

  it('with the default limit of 1 a driver with a delivery is busy, as before', async () => {
    const a = await request(senders[0], 1);
    const b = await request(senders[1], 2);
    expect((await assign(a)).statusCode).toBe(200);
    const second = await assign(b);
    expect(second.statusCode).toBe(409);
    expect(second.json().error).toBe('driver_busy');
    for (const [id, s] of [[a, senders[0]], [b, senders[1]]] as const) await w.call('POST', `/trips/${id}/cancel`, s.token, {});
  });

  it('the manager sets how many a driver may carry (1 to 8) for the region', async () => {
    const r = await setBatch(3);
    expect(r.statusCode).toBe(200);
    expect(r.json().maxBatchTrips).toBe(3);
    expect((await setBatch(9)).statusCode).toBe(400);
    expect((await setBatch(0)).statusCode).toBe(400);
    expect((await w.call('GET', '/dispatch/settings', w.manager.token)).json().regions[0].maxBatchTrips).toBe(3);
  });

  let A = '', B = '', C = '';
  it('a driver takes several deliveries, up to the limit; a ride never mixes with them', async () => {
    A = await request(senders[0], 1);
    B = await request(senders[1], 2);
    C = await request(senders[2], 3);
    const D4 = await request(senders[3], 4);
    expect((await assign(A)).statusCode).toBe(200);
    expect((await step(A, 'accept')).statusCode).toBe(200);
    expect((await assign(B)).statusCode).toBe(200);
    // an offer waiting for an answer is what the driver sees first
    expect((await current())?.id).toBe(B);
    expect((await step(B, 'accept')).statusCode).toBe(200);
    expect((await assign(C)).statusCode).toBe(200); // the third is only offered, and already holds a place
    expect((await assign(D4)).json().error).toBe('batch_full');
    await w.call('POST', `/trips/${D4}/cancel`, senders[3].token, {});

    const ride = await w.register('مسافر سواری');
    const { id: rideId } = await w.requestTrip(ride);
    expect((await assign(rideId)).json().error).toBe('driver_busy');
    await w.call('POST', `/trips/${rideId}/cancel`, ride.token, {});
  });

  it('the round: every pickup first, then every drop-off, in the order the trips were accepted', async () => {
    expect((await step(C, 'reject')).statusCode).toBe(200); // C goes back to the queue; A and B stay
    const p = await plan();
    expect(p.trips.map((t) => t.id).sort()).toEqual([A, B].sort());
    expect(p.stops.map((s) => `${s.kind}:${s.tripId}`)).toEqual([`PICKUP:${A}`, `PICKUP:${B}`, `DROPOFF:${A}`, `DROPOFF:${B}`]);
    expect(p.stops.filter((s) => s.next).map((s) => `${s.kind}:${s.tripId}`)).toEqual([`PICKUP:${A}`]);
    expect((await current())?.id).toBe(A);

    // the second parcel cannot be collected before the first
    expect((await step(B, 'arrive')).json().error).toBe('out_of_order');
    expect((await step(A, 'arrive')).statusCode).toBe(200);
    expect((await step(A, 'start')).statusCode).toBe(200); // parcel A is on board
    expect((await plan()).stops.find((s) => s.next)).toMatchObject({ kind: 'PICKUP', tripId: B });
    expect((await current())?.id).toBe(B);
    expect((await step(A, 'arrive-destination')).json().error).toBe('out_of_order'); // B is still to be collected
    expect((await step(B, 'arrive')).statusCode).toBe(200);
    expect((await step(B, 'start')).statusCode).toBe(200);
  });

  it('once every parcel is on board the round only delivers: no new pickup; the position goes to every trip on board', async () => {
    expect((await assign(C)).json().error).toBe('batch_closed');
    expect((await w.call('POST', '/drivers/me/location', d.token, { lat: 29.62, lng: 52.52 })).statusCode).toBe(200);
    for (const id of [A, B]) {
      const n = await w.pool.query('SELECT count(*)::int AS n FROM trip_track_points WHERE trip_id = $1', [id]);
      expect(n.rows[0].n).toBe(1);
    }
    expect((await plan()).stops.find((s) => s.next)).toMatchObject({ kind: 'DROPOFF', tripId: A });
  });

  it('deliveries go in the same order, each ended with the code of its own recipient', async () => {
    const before = sent.length;
    expect((await step(B, 'arrive-destination')).json().error).toBe('out_of_order'); // A first
    expect((await step(A, 'arrive-destination')).statusCode).toBe(200);
    expect(sent[before].mobile).toBe('09120000001');
    const codeA = /\d{5}/.exec(sent[before].text)![0];
    expect((await step(A, 'deliver', { code: codeA })).statusCode).toBe(200);
    expect((await current())?.id).toBe(B);

    expect((await step(B, 'arrive-destination')).statusCode).toBe(200);
    expect(sent[before + 1].mobile).toBe('09120000002');
    const codeB = /\d{5}/.exec(sent[before + 1].text)![0];
    // the code of the first recipient does not deliver the second parcel
    if (codeA !== codeB) expect((await step(B, 'deliver', { code: codeA })).json().error).toBe('wrong_code');
    expect((await step(B, 'deliver', { code: codeB })).statusCode).toBe(200);
    expect((await plan()).stops).toEqual([]);
    expect(await current()).toBeNull();
    await w.call('POST', `/trips/${C}/cancel`, senders[2].token, {});
  });

  it('a driver with a ride cannot take a delivery either', async () => {
    const ride = await w.register('مسافر دوم');
    const { id: rideId } = await w.requestTrip(ride);
    expect((await assign(rideId)).statusCode).toBe(200);
    expect((await step(rideId, 'accept')).statusCode).toBe(200);
    const x = await request(senders[4], 5);
    expect((await assign(x)).json().error).toBe('driver_busy');
    await w.call('POST', `/trips/${x}/cancel`, senders[4].token, {});
    await w.call('POST', `/trips/${rideId}/cancel`, ride.token, {});
  });
});
