import type { MapLeg, TripMapData } from './api';
import { faNumber } from './pricingUi';

/** Who is looking: the driver (the map says "you"), the passenger or a manager (it says "the driver"). */
export type MapViewer = 'driver' | 'passenger' | 'manager';

/** "۸۵۰ متر" under a kilometre, "۱۲٫۳ کیلومتر" above; rounded to 10 m / 100 m. */
export function distanceText(meters: number): string {
  if (meters < 1000) return `${faNumber(Math.max(10, Math.round(meters / 10) * 10))} متر`;
  return `${faNumber(Math.round(meters / 100) / 10)} کیلومتر`;
}

/** "۴٫۲ کیلومتر، حدود ۸ دقیقه", with "(تقریبی)" when the router could not be asked. */
export function legText(leg: MapLeg): string {
  return `${distanceText(leg.distanceMeters)}، حدود ${faNumber(leg.durationMinutes)} دقیقه${leg.source === 'STRAIGHT_LINE' ? ' (تقریبی)' : ''}`;
}

/** Everything the map must show: both ends, the driver and every point of the roads. [lng, lat] pairs. */
export function mapPoints(d: TripMapData): [number, number][] {
  const pts: [number, number][] = [[d.origin.lng, d.origin.lat], [d.destination.lng, d.destination.lat]];
  if (d.driverLocation) pts.push([d.driverLocation.lng, d.driverLocation.lat]);
  for (const leg of [d.pickup, d.trip, d.traveled]) if (leg) pts.push(...leg.coordinates);
  return pts;
}

/** The headline over the map: how far the driver is from the pickup. */
export function pickupHeadline(viewer: MapViewer, leg: MapLeg): string {
  return `${viewer === 'driver' ? 'فاصلهٔ شما تا مبدأ' : 'فاصلهٔ راننده تا مبدأ'}: ${distanceText(leg.distanceMeters)}، حدود ${faNumber(leg.durationMinutes)} دقیقه`;
}

/** The name of the driver's dot and of the road to the pickup. */
export const driverDotLabel = (viewer: MapViewer): string => (viewer === 'driver' ? 'موقعیت شما' : 'موقعیت راننده');
export const pickupRoadLabel = (viewer: MapViewer): string => (viewer === 'driver' ? 'مسیر شما تا مبدأ' : 'مسیر راننده تا مبدأ');

/** [[west, south], [east, north]], or null with no points. */
export function boundsOf(points: [number, number][]): [[number, number], [number, number]] | null {
  if (points.length === 0) return null;
  let w = points[0][0];
  let e = w;
  let s = points[0][1];
  let n = s;
  for (const [x, y] of points) {
    w = Math.min(w, x);
    e = Math.max(e, x);
    s = Math.min(s, y);
    n = Math.max(n, y);
  }
  return [[w, s], [e, n]];
}
