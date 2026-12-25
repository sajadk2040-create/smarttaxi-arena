import type { TripRow } from './dispatch.js';

const LIVE = ['ACCEPTED', 'ARRIVED', 'ON_TRIP'];
export type PlanTrip = {
  id: string;
  code: string;
  status: string;
  acceptedAt: Date | string | null;
  origin: { title: string; lat: number; lng: number };
  destination: { title: string; lat: number; lng: number };
  recipientName: string | null;
};
export type Stop = {
  kind: 'PICKUP' | 'DROPOFF';
  tripId: string;
  code: string;
  title: string;
  lat: number;
  lng: number;
  done: boolean;
  next: boolean;
  recipientName: string | null;
};

export const toPlanTrip = (t: TripRow): PlanTrip => ({
  id: t.id,
  code: t.code,
  status: t.status,
  acceptedAt: t.accepted_at,
  origin: { title: t.origin_title, lat: t.origin_lat, lng: t.origin_lng },
  destination: { title: t.destination_title, lat: t.dest_lat, lng: t.dest_lng },
  recipientName: t.recipient_name,
});

const at = (t: PlanTrip) => (t.acceptedAt === null ? Infinity : new Date(t.acceptedAt).getTime());

/**
 * The driver's round. The trips are taken in the order they were accepted: first every pickup in that order, then every drop-off in that
 * same order. (A trip only offered, not yet accepted, is not part of the round.) `next` marks the first stop not yet done.
 */
export function buildPlan(trips: PlanTrip[]): Stop[] {
  const live = trips.filter((t) => LIVE.includes(t.status)).sort((a, b) => at(a) - at(b) || a.code.localeCompare(b.code));
  const stops: Stop[] = [
    ...live.map((t) => ({ kind: 'PICKUP' as const, tripId: t.id, code: t.code, title: t.origin.title, lat: t.origin.lat, lng: t.origin.lng, done: t.status === 'ON_TRIP', next: false, recipientName: null })),
    ...live.map((t) => ({ kind: 'DROPOFF' as const, tripId: t.id, code: t.code, title: t.destination.title, lat: t.destination.lat, lng: t.destination.lng, done: false, next: false, recipientName: t.recipientName })),
  ];
  const next = stops.findIndex((s) => !s.done);
  return stops.map((s, i) => ({ ...s, next: i === next }));
}

/** 'out_of_order' when the driver tries a stop that is not the next one of the round. A single trip has no order to keep. */
export function turnIssue(trips: PlanTrip[], tripId: string, kind: 'PICKUP' | 'DROPOFF'): 'out_of_order' | null {
  if (trips.filter((t) => LIVE.includes(t.status)).length <= 1) return null;
  const next = buildPlan(trips).find((s) => s.next);
  return next && next.tripId === tripId && next.kind === kind ? null : 'out_of_order';
}

/** The id of the trip the driver deals with now: an offer waiting for an answer first, else the trip of the next stop of the round. */
export function currentTripId(trips: PlanTrip[]): string | null {
  const offered = trips.find((t) => t.status === 'ASSIGNED');
  if (offered) return offered.id;
  const next = buildPlan(trips).find((s) => s.next);
  return next?.tripId ?? trips[0]?.id ?? null;
}
