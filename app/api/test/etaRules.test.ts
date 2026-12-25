import { describe, expect, it } from 'vitest';
import { etaForTrip, scheduleStops } from '../src/modules/trips/etaRules';
import { buildPlan, type PlanTrip } from '../src/modules/trips/planRules';

const trip = (id: string, status: string, acceptedAt: string): PlanTrip => ({
  id, code: `TR-${id}`, status, acceptedAt,
  origin: { title: `مبدأ ${id}`, lat: 29.6, lng: 52.5 },
  destination: { title: `مقصد ${id}`, lat: 29.7, lng: 52.6 },
  recipientName: null,
});
const A = (s = 'ACCEPTED') => trip('A', s, '2026-12-12T08:00:00Z');
const B = (s = 'ACCEPTED') => trip('B', s, '2026-12-12T08:05:00Z');
const C = (s = 'ACCEPTED') => trip('C', s, '2026-12-12T08:10:00Z');

describe('scheduleStops: when the driver reaches each stop', () => {
  it('adds the driving to each stop and 3 minutes at every stop before it', () => {
    // pickup A, pickup B, drop-off A, drop-off B with legs 5, 4, 6, 2
    const s = scheduleStops(buildPlan([A(), B()]), [5, 4, 6, 2]);
    expect(s.map((x) => x.etaMinutes)).toEqual([5, 12, 21, 26]);
    expect(s.map((x) => x.travelMinutes)).toEqual([5, 4, 6, 2]);
  });
  it('a stop already done has no time, and the legs belong to the stops still to do', () => {
    const s = scheduleStops(buildPlan([A('ON_TRIP'), B()]), [7, 3, 4]); // to pickup B, then drop-off A, then drop-off B
    expect(s.map((x) => x.etaMinutes)).toEqual([null, 7, 3 + 7 + 3, 4 + 3 + 7 + 3 + 3].map((x, i) => (i === 0 ? null : x)));
    expect(s[0].done).toBe(true);
  });
  it('says nothing when the position of the driver is not known', () => {
    expect(scheduleStops(buildPlan([A(), B()]), null).every((x) => x.etaMinutes === null)).toBe(true);
  });
});

describe('etaForTrip: what one sender is told', () => {
  const legs = [5, 4, 6, 2];
  const stops = scheduleStops(buildPlan([A(), B()]), legs);
  it('the first sender: the way to their pickup, then their drop-off after the other parcel', () => {
    const e = etaForTrip(stops, 'A')!;
    expect(e).toMatchObject({ position: 1, parcels: 2, pickup: { done: false, etaMinutes: 5 }, dropoff: { etaMinutes: 21 } });
    expect(e.ahead).toHaveLength(1); // only their own pickup is before it
    expect(e.ahead[0]).toMatchObject({ kind: 'PICKUP', mine: true, etaMinutes: 5 });
  });
  it('the second sender: the first pickup, the hand-over, then the way to their own pickup', () => {
    const e = etaForTrip(stops, 'B')!;
    expect(e).toMatchObject({ position: 2, parcels: 2, pickup: { etaMinutes: 12 }, dropoff: { etaMinutes: 26 } });
    expect(e.ahead.map((a) => `${a.kind}:${a.mine}:${a.etaMinutes}`)).toEqual(['PICKUP:false:5', 'PICKUP:true:12']);
    expect(e.ahead[1]).toMatchObject({ travelMinutes: 4, serviceMinutes: 3 });
  });
  it('after the pickups the target is the drop-off, with the drop-offs before it', () => {
    const later = scheduleStops(buildPlan([A('ON_TRIP'), B('ON_TRIP')]), [6, 2]); // drop-off A, drop-off B
    const e = etaForTrip(later, 'B')!;
    expect(e.pickup.done).toBe(true);
    expect(e.ahead.map((a) => `${a.kind}:${a.mine}:${a.etaMinutes}`)).toEqual(['DROPOFF:false:6', 'DROPOFF:true:11']);
  });
  it('the recipient waits for the drop-off: every stop before it counts', () => {
    const first = etaForTrip(stops, 'A')!;
    expect(first.dropoffAhead.map((x) => `${x.kind}:${x.mine}`)).toEqual(['PICKUP:true', 'PICKUP:false', 'DROPOFF:true']);
    expect(first.dropoffAhead.length - 1).toBe(2); // stops before the drop-off itself: own pickup and the other parcel's pickup
    const second = etaForTrip(stops, 'B')!;
    expect(second.dropoffAhead.map((x) => `${x.kind}:${x.mine}`)).toEqual(['PICKUP:false', 'PICKUP:true', 'DROPOFF:false', 'DROPOFF:true']);
    expect(second.dropoffAhead.length - 1).toBe(3);
    // once its parcel is on board only the drop-offs before it are left
    const onBoard = etaForTrip(scheduleStops(buildPlan([A('ON_TRIP'), B('ON_TRIP')]), [6, 2]), 'B')!;
    expect(onBoard.dropoffAhead.map((x) => `${x.kind}:${x.mine}`)).toEqual(['DROPOFF:false', 'DROPOFF:true']);
  });
  it('the third sender counts both pickups ahead of theirs; an unknown trip has no answer', () => {
    const three = scheduleStops(buildPlan([A(), B(), C()]), [5, 4, 4, 6, 2, 2]);
    expect(etaForTrip(three, 'C')!.ahead.map((a) => a.mine)).toEqual([false, false, true]);
    expect(etaForTrip(three, 'Z')).toBeNull();
  });
});
