import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { runAutoDispatch } from '../src/modules/trips/autoDispatch';
import { createWorld, type Driver, type User } from './helpers/world';

const url = process.env.DATABASE_URL;

describe.skipIf(!url)("automatic offers on top of a driver's batch, with the manager's approval (integration)", () => {
  let w: Awaited<ReturnType<typeof createWorld>>;
  let d: Driver;
  const s: User[] = [];
  const delivery = (n: number) => ({ tripType: 'DELIVERY', recipientName: `گیرنده ${n}`, recipientPhone: `0912000000${n}` });

  beforeAll(async () => {
    w = await createWorld();
    d = await w.makeDriver('راننده خودکار', { online: true });
    for (let i = 1; i <= 6; i++) s.push(await w.register(`فرستنده ${i}`));
  }, 60000);
  afterAll(async () => w.close());

  const settings = (change: object) => w.call('PUT', `/dispatch/settings/${w.regionId}`, w.manager.token, change);
  const request = async (i: number) => (await w.requestTrip(s[i], delivery(i + 1))).id;
  // the driver's position must be fresh each time automatic dispatch looks
  const run = async () => {
    await w.call('POST', '/drivers/me/location', d.token, { lat: 29.6, lng: 52.5 });
    return runAutoDispatch(w.pool);
  };
  const offers = async () => ((await w.call('GET', '/drivers/me/offers', d.token)).json().items as { trip: { id: string } }[]).map((x) => x.trip.id);
  const proposals = async () => (await w.call('GET', '/dispatch/proposals', w.manager.token)).json().items as { id: string; tripId: string; tripCode: string; driver: { fullName: string; activeTrips: number }; distanceMeters: number | null }[];
  const decide = (id: string, what: 'approve' | 'reject', token = w.manager.token) => w.call('POST', `/dispatch/proposals/${id}/${what}`, token, {});
  const claim = (id: string) => w.call('POST', `/trips/${id}/claim`, d.token, {});
  const notes = async (u: { token: string }, kind: string) => ((await w.call('GET', '/notifications', u.token)).json().items as { kind: string }[]).filter((n) => n.kind === kind);
  const at = (id: string, elapsed: number) =>
    w.pool.query(`UPDATE trips SET offers_started_at = now() - make_interval(secs => $2::double precision), offers_ends_at = now() - make_interval(secs => $2::double precision) + interval '120 seconds' WHERE id = $1`, [id, elapsed]);
  const proposalStatus = async (tripId: string) => (await w.pool.query('SELECT status FROM batch_proposals WHERE trip_id = $1', [tripId])).rows.map((x) => x.status as string);

  let A = '';
  it('a driver who already carries a delivery is not offered another unless the region allows batches', async () => {
    expect((await settings({ mode: 'AUTO', offerWaveSizes: [3], maxBatchTrips: 3 })).json()).toMatchObject({ autoBatch: false, autoBatchApproval: true, maxBatchTrips: 3 });
    A = await request(0);
    expect((await w.call('POST', `/trips/${A}/assign`, w.manager.token, { driverId: d.driverId })).statusCode).toBe(200);
    expect((await w.call('POST', `/trips/${A}/accept`, d.token, {})).statusCode).toBe(200);
    const B = await request(1);
    expect(await run()).toBe(0);
    expect(await offers()).toEqual([]);
    expect(await proposals()).toEqual([]);
    await w.call('POST', `/trips/${B}/cancel`, s[1].token, {});
  });

  it('with batches allowed and approval required, the offer waits for the manager, who is told', async () => {
    expect((await settings({ autoBatch: true })).json()).toMatchObject({ autoBatch: true, autoBatchApproval: true });
    const B = await request(1);
    expect(await run()).toBe(1);
    expect(await run()).toBe(0); // the same wave is not asked twice
    expect(await offers()).toEqual([]); // not offered to the driver yet
    const list = await proposals();
    expect(list).toHaveLength(1);
    expect(list[0]).toMatchObject({ tripId: B, driver: { fullName: 'راننده خودکار', activeTrips: 1 } });
    expect(list[0].distanceMeters).toBe(0); // measured from the last pickup still to do (the same place in this test)
    expect(await notes(w.manager, 'BATCH_PROPOSAL')).toHaveLength(1);
    expect((await w.call('GET', `/trips/${B}`, w.manager.token)).json().events.map((e: { type: string }) => e.type)).toEqual(expect.arrayContaining(['BATCH_PROPOSED']));

    // a passenger cannot see or decide
    expect((await w.call('GET', '/dispatch/proposals', s[2].token)).statusCode).toBe(403);
    expect((await decide(list[0].id, 'approve', s[2].token)).statusCode).toBe(404);
    expect((await decide('00000000-0000-0000-0000-000000000000', 'approve')).statusCode).toBe(404);

    // no: the driver is never offered it, and it does not come back
    expect((await decide(list[0].id, 'reject')).json()).toEqual({ rejected: true });
    expect((await decide(list[0].id, 'reject')).json().error).toBe('already_decided');
    expect(await run()).toBe(0);
    expect(await offers()).toEqual([]);
    expect(await proposals()).toEqual([]);
    await w.call('POST', `/trips/${B}/cancel`, s[1].token, {});
  });

  it('a proposal whose window runs out is closed with the trip', async () => {
    const B2 = await request(1);
    expect(await run()).toBe(1);
    expect(await proposalStatus(B2)).toEqual(['PENDING']);
    await at(B2, 125);
    expect(await run()).toBe(0);
    expect(await proposalStatus(B2)).toEqual(['EXPIRED']);
    expect(await proposals()).toEqual([]);
    await w.call('POST', `/trips/${B2}/cancel`, s[1].token, {});
  });

  let C = '';
  it('yes: the driver is offered the delivery, takes it, and the round has two parcels', async () => {
    C = await request(2);
    expect(await run()).toBe(1);
    const [p] = await proposals();
    expect((await decide(p.id, 'approve')).json()).toEqual({ approved: true });
    expect((await decide(p.id, 'approve')).json().error).toBe('already_decided');
    expect(await offers()).toEqual([C]);
    expect(await notes(d, 'OFFER')).not.toHaveLength(0);
    expect((await claim(C)).statusCode).toBe(200);
    const plan = (await w.call('GET', '/drivers/me/plan', d.token)).json();
    expect(plan.stops.map((x: { kind: string; tripId: string }) => `${x.kind}:${x.tripId}`)).toEqual([`PICKUP:${A}`, `PICKUP:${C}`, `DROPOFF:${A}`, `DROPOFF:${C}`]);
  });

  it('without the approval requirement it is offered directly; at the limit nothing more is offered', async () => {
    expect((await settings({ autoBatchApproval: false })).json().autoBatchApproval).toBe(false);
    const D4 = await request(3);
    expect(await run()).toBe(1);
    expect(await proposals()).toEqual([]);
    expect(await offers()).toEqual([D4]); // the driver already has two: room for a third
    expect((await claim(D4)).statusCode).toBe(200);
    const E5 = await request(4);
    expect(await run()).toBe(0); // three is the limit
    expect(await offers()).toEqual([]);
    await w.call('POST', `/trips/${E5}/cancel`, s[4].token, {});
  });

  it('once every parcel is on board no batch is offered; and a ride is never offered to a driver who has deliveries', async () => {
    const trips = (await w.call('GET', '/drivers/me/plan', d.token)).json().trips as { id: string }[];
    expect(trips).toHaveLength(3);
    for (const t of trips) {
      expect((await w.call('POST', `/trips/${t.id}/arrive`, d.token, {})).statusCode).toBe(200);
      expect((await w.call('POST', `/trips/${t.id}/start`, d.token, {})).statusCode).toBe(200);
    }
    // limit raised so that only "closed" can stop it
    expect((await settings({ maxBatchTrips: 5 })).statusCode).toBe(200);
    const F6 = await request(5);
    expect(await run()).toBe(0);
    expect(await offers()).toEqual([]);
    await w.call('POST', `/trips/${F6}/cancel`, s[5].token, {});

    const rider = await w.register('مسافر سواری');
    await w.requestTrip(rider);
    expect(await run()).toBe(0); // a ride needs a free driver
    expect(await offers()).toEqual([]);
  });
});
