export type Fix = { lat: number; lng: number; at: Date };

/** A fix less accurate than this (metres) is not used to measure distance. */
export const MAX_ACCURACY_M = 100;
/** Movement below this between two stored points is GPS jitter. */
export const MIN_SEGMENT_M = 5;
/** Two stored points must be at least this far apart in time. */
export const MIN_INTERVAL_S = 2;
/** 180 km/h: faster than this between two fixes is a GPS jump, not driving. */
export const MAX_SPEED_MPS = 50;
/** A driver position older than this is not shown or used for distance to the origin. */
export const LOCATION_FRESH_S = 120;

const R = 6_371_000;
const rad = (d: number) => (d * Math.PI) / 180;

export function haversineMeters(a: { lat: number; lng: number }, b: { lat: number; lng: number }): number {
  const dLat = rad(b.lat - a.lat);
  const dLng = rad(b.lng - a.lng);
  const h = Math.sin(dLat / 2) ** 2 + Math.cos(rad(a.lat)) * Math.cos(rad(b.lat)) * Math.sin(dLng / 2) ** 2;
  return 2 * R * Math.asin(Math.sqrt(h));
}

export type TrackReason = 'inaccurate' | 'out_of_order' | 'too_soon' | 'too_close' | 'too_fast';
export type TrackDecision = { accepted: true; segmentMeters: number } | { accepted: false; reason: TrackReason };

/** Decides whether a new fix becomes a track point, and how many metres it adds to the trip. */
export function judgeFix(prev: Fix | null, next: Fix, accuracyM: number | null): TrackDecision {
  if (accuracyM !== null && accuracyM > MAX_ACCURACY_M) return { accepted: false, reason: 'inaccurate' };
  if (!prev) return { accepted: true, segmentMeters: 0 };
  const seconds = (next.at.getTime() - prev.at.getTime()) / 1000;
  if (seconds <= 0) return { accepted: false, reason: 'out_of_order' };
  if (seconds < MIN_INTERVAL_S) return { accepted: false, reason: 'too_soon' };
  const meters = haversineMeters(prev, next);
  if (meters < MIN_SEGMENT_M) return { accepted: false, reason: 'too_close' };
  if (meters / seconds > MAX_SPEED_MPS) return { accepted: false, reason: 'too_fast' };
  return { accepted: true, segmentMeters: meters };
}
