import type { Stop } from './planRules.js';

/** Minutes spent at a stop: collecting a parcel, handing one over. */
export const SERVICE_MIN = { PICKUP: 3, DROPOFF: 3 } as const;

export type StopEta = Stop & {
  /** Minutes from now until the driver is there; null when done or when the driver's position is unknown. */
  etaMinutes: number | null;
  /** The driving part of it (from the stop before) and the time spent at the stop itself. */
  travelMinutes: number | null;
  serviceMinutes: number;
};

const key = (s: Stop) => `${s.kind}:${s.tripId}`;

/**
 * When the driver reaches each stop of the round. `legMinutes[i]` is the driving time to the i-th stop still to do, from the driver
 * for the first and from the stop before for the others; after each stop the driver spends SERVICE_MIN there. Without legs (the driver's
 * position is unknown) nothing can be said.
 */
export function scheduleStops(stops: Stop[], legMinutes: number[] | null): StopEta[] {
  const eta = new Map<string, { at: number; travel: number }>();
  if (legMinutes) {
    let clock = 0;
    stops
      .filter((s) => !s.done)
      .forEach((s, i) => {
        const travel = legMinutes[i] ?? 0;
        eta.set(key(s), { at: clock + travel, travel });
        clock = clock + travel + SERVICE_MIN[s.kind];
      });
  }
  return stops.map((s) => ({ ...s, etaMinutes: eta.get(key(s))?.at ?? null, travelMinutes: eta.get(key(s))?.travel ?? null, serviceMinutes: SERVICE_MIN[s.kind] }));
}

export type AheadStop = { kind: 'PICKUP' | 'DROPOFF'; mine: boolean; etaMinutes: number | null; travelMinutes: number | null; serviceMinutes: number };
export type TripEta = {
  /** This trip's place in the round (1 = accepted first) and how many parcels the driver carries in all. */
  position: number;
  parcels: number;
  pickup: { done: boolean; etaMinutes: number | null };
  dropoff: { etaMinutes: number | null };
  /** The stops the driver does before (and including) the next one of this trip: no addresses, only what they cost in time. */
  ahead: AheadStop[];
  /** The same up to this trip's drop-off, which is what the recipient waits for. */
  dropoffAhead: AheadStop[];
};

/** What one sender or recipient is told: their own times, and the stops of other parcels that come first as times only. */
export function etaForTrip(stops: StopEta[], tripId: string): TripEta | null {
  const mine = stops.filter((s) => s.tripId === tripId);
  if (mine.length === 0) return null;
  const pickup = mine.find((s) => s.kind === 'PICKUP')!;
  const dropoff = mine.find((s) => s.kind === 'DROPOFF')!;
  const order = stops.filter((s) => s.kind === 'PICKUP').map((s) => s.tripId);
  const pending = stops.filter((s) => !s.done);
  const target = pickup.done ? dropoff : pickup;
  const upTo = pending.findIndex((s) => s === target);
  const upToDropoff = pending.findIndex((s) => s === dropoff);
  const asAhead = (list: StopEta[]): AheadStop[] =>
    list.map((s) => ({ kind: s.kind, mine: s.tripId === tripId, etaMinutes: s.etaMinutes, travelMinutes: s.travelMinutes, serviceMinutes: s.serviceMinutes }));
  return {
    position: order.indexOf(tripId) + 1,
    parcels: order.length,
    pickup: { done: pickup.done, etaMinutes: pickup.etaMinutes },
    dropoff: { etaMinutes: dropoff.etaMinutes },
    ahead: asAhead(upTo < 0 ? [] : pending.slice(0, upTo + 1)),
    dropoffAhead: asAhead(upToDropoff < 0 ? [] : pending.slice(0, upToDropoff + 1)),
  };
}
