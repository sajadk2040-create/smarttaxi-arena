import { describe, expect, it } from 'vitest';
import { assignIssue, batchIssue, type DriverFacts } from '../src/modules/trips/dispatchRules';
import { buildPlan, currentTripId, turnIssue, type PlanTrip } from '../src/modules/trips/planRules';

const del = (status: string) => ({ tripType: 'DELIVERY', status });
const ride = (status: string) => ({ tripType: 'ONE_WAY', status });
const batch = (max: number, tripType = 'DELIVERY') => ({ tripType, maxBatch: max });

describe('batchIssue: may a driver take one more?', () => {
  it('a free driver may take anything', () => {
    expect(batchIssue([], batch(1))).toBeNull();
    expect(batchIssue([], undefined)).toBeNull();
  });
  it('with a limit of 1, or without saying what is coming, a driver with a trip is busy (as before)', () => {
    expect(batchIssue([del('ACCEPTED')], batch(1))).toBe('driver_busy');
    expect(batchIssue([del('ACCEPTED')], undefined)).toBe('driver_busy');
    expect(batchIssue([ride('ACCEPTED')], batch(1))).toBe('driver_busy');
  });
  it('a delivery joins deliveries up to the limit, while something is still to be picked up', () => {
    expect(batchIssue([del('ACCEPTED')], batch(3))).toBeNull();
    expect(batchIssue([del('ON_TRIP'), del('ARRIVED')], batch(3))).toBeNull();
    expect(batchIssue([del('ASSIGNED')], batch(3))).toBeNull();
    expect(batchIssue([del('ACCEPTED'), del('ACCEPTED'), del('ACCEPTED')], batch(3))).toBe('batch_full');
  });
  it('once every parcel is on board the round only delivers: no new pickups', () => {
    expect(batchIssue([del('ON_TRIP')], batch(3))).toBe('batch_closed');
    expect(batchIssue([del('ON_TRIP'), del('ON_TRIP')], batch(3))).toBe('batch_closed');
  });
  it('rides never mix with anything, in either direction', () => {
    expect(batchIssue([del('ACCEPTED')], batch(3, 'ONE_WAY'))).toBe('driver_busy');
    expect(batchIssue([ride('ACCEPTED')], batch(3))).toBe('driver_busy');
  });
});

describe('assignIssue with a batch', () => {
  const facts = (activeTrips: { tripType: string; status: string }[]): DriverFacts => ({
    status: 'APPROVED', isOnline: true, regionId: null, hasActiveVehicle: true, documentsValid: true, hasActiveTrip: activeTrips.length > 0, activeTrips,
  });
  it('lets a driver with a delivery take another when the region allows', () => {
    expect(assignIssue(facts([del('ACCEPTED')]), 'r', batch(2))).toBeNull();
    expect(assignIssue(facts([del('ACCEPTED')]), 'r')).toBe('driver_busy'); // callers that do not know the batch rule keep the old behaviour
    expect(assignIssue(facts([del('ACCEPTED'), del('ACCEPTED')]), 'r', batch(2))).toBe('batch_full');
    expect(assignIssue({ ...facts([]), hasActiveTrip: true }, 'r', batch(5))).toBe('driver_busy'); // busy but no list: still busy
  });
});

const trip = (id: string, status: string, acceptedAt: string | null): PlanTrip => ({
  id, code: `TR-${id}`, status, acceptedAt,
  origin: { title: `مبدأ ${id}`, lat: 29.6, lng: 52.5 },
  destination: { title: `مقصد ${id}`, lat: 29.7, lng: 52.6 },
  recipientName: `گیرنده ${id}`,
});
const A = (s = 'ACCEPTED') => trip('A', s, '2026-12-09T08:00:00Z');
const B = (s = 'ACCEPTED') => trip('B', s, '2026-12-09T08:05:00Z');
const C = (s = 'ACCEPTED') => trip('C', s, '2026-12-09T08:10:00Z');

describe('buildPlan: every pickup first, then every drop-off, each in the order the trips were accepted', () => {
  it('lists the stops in that order and marks the next one', () => {
    const plan = buildPlan([C(), A(), B()]); // given out of order on purpose
    expect(plan.map((s) => `${s.kind}:${s.tripId}`)).toEqual(['PICKUP:A', 'PICKUP:B', 'PICKUP:C', 'DROPOFF:A', 'DROPOFF:B', 'DROPOFF:C']);
    expect(plan.filter((s) => s.next).map((s) => `${s.kind}:${s.tripId}`)).toEqual(['PICKUP:A']);
  });
  it('a collected parcel is done; the next stop moves on, and after the last pickup the first drop-off is next', () => {
    expect(buildPlan([A('ON_TRIP'), B()]).find((s) => s.next)).toMatchObject({ kind: 'PICKUP', tripId: 'B' });
    const p = buildPlan([A('ON_TRIP'), B('ON_TRIP')]);
    expect(p.filter((s) => s.done).map((s) => s.tripId)).toEqual(['A', 'B']);
    expect(p.find((s) => s.next)).toMatchObject({ kind: 'DROPOFF', tripId: 'A', recipientName: 'گیرنده A' });
  });
  it('a trip only offered is not in the round, and a delivered one is gone', () => {
    expect(buildPlan([A(), B('ASSIGNED'), C('COMPLETED')]).map((s) => s.tripId)).toEqual(['A', 'A']);
    expect(buildPlan([])).toEqual([]);
  });
});

describe('turnIssue: the driver keeps the order of the round', () => {
  it('only the next stop is allowed when there are several trips', () => {
    expect(turnIssue([A(), B()], 'A', 'PICKUP')).toBeNull();
    expect(turnIssue([A(), B()], 'B', 'PICKUP')).toBe('out_of_order');
    expect(turnIssue([A('ON_TRIP'), B()], 'B', 'PICKUP')).toBeNull();
    expect(turnIssue([A('ON_TRIP'), B()], 'A', 'DROPOFF')).toBe('out_of_order'); // B is still to be collected
    expect(turnIssue([A('ON_TRIP'), B('ON_TRIP')], 'B', 'DROPOFF')).toBe('out_of_order');
    expect(turnIssue([A('ON_TRIP'), B('ON_TRIP')], 'A', 'DROPOFF')).toBeNull();
  });
  it('a single trip has no order to keep', () => {
    expect(turnIssue([A()], 'A', 'PICKUP')).toBeNull();
    expect(turnIssue([A('ON_TRIP')], 'A', 'DROPOFF')).toBeNull();
    expect(turnIssue([], 'A', 'DROPOFF')).toBeNull();
  });
});

describe('currentTripId: what the driver deals with now', () => {
  it('an offer waiting for an answer comes first, then the trip of the next stop', () => {
    expect(currentTripId([A(), B('ASSIGNED')])).toBe('B');
    expect(currentTripId([A('ON_TRIP'), B()])).toBe('B'); // B is still to be collected
    expect(currentTripId([A('ON_TRIP'), B('ON_TRIP')])).toBe('A'); // the first drop-off
    expect(currentTripId([])).toBeNull();
  });
});

