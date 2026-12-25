import { describe, expect, it } from 'vitest';
import type { TripMapData } from '../src/api';
import { faNumber } from '../src/pricingUi';
import { boundsOf, distanceText, driverDotLabel, legText, mapPoints, pickupHeadline, pickupRoadLabel } from '../src/tripMapUi';

const data: TripMapData = {
  origin: { title: 'میدان', lat: 29.65, lng: 52.55 },
  destination: { title: 'فرودگاه', lat: 29.54, lng: 52.59 },
  driverLocation: { lat: 29.6, lng: 52.5, ageSeconds: 5 },
  pickup: { distanceMeters: 7000, durationMinutes: 11, source: 'ROUTER', coordinates: [[52.5, 29.6], [52.55, 29.65]] },
  trip: { distanceMeters: 14000, durationMinutes: 22, source: 'STRAIGHT_LINE', coordinates: [[52.55, 29.65], [52.59, 29.54]] },
  traveled: { distanceMeters: 3000, coordinates: [[52.55, 29.65], [52.56, 29.63], [52.57, 29.6]] },
};

describe('distanceText', () => {
  it('uses metres under a kilometre and kilometres above', () => {
    expect(distanceText(850)).toBe(`${faNumber(850)} متر`);
    expect(distanceText(4)).toBe(`${faNumber(10)} متر`);
    expect(distanceText(12340)).toBe(`${faNumber(12.3)} کیلومتر`);
  });
});

describe('legText', () => {
  it('gives distance and minutes, and marks an estimate', () => {
    expect(legText(data.pickup!)).toBe(`${faNumber(7)} کیلومتر، حدود ${faNumber(11)} دقیقه`);
    expect(legText(data.trip)).toContain('(تقریبی)');
  });
});

describe('the area the map must show', () => {
  it('lists both ends, the driver and every point of the roads', () => {
    expect(mapPoints(data)).toHaveLength(2 + 1 + 2 + 2 + 3);
    expect(mapPoints({ ...data, driverLocation: null, pickup: null, traveled: null })).toHaveLength(2 + 2);
  });
  it('boxes them, or answers null with none', () => {
    expect(boundsOf(mapPoints(data))).toEqual([[52.5, 29.54], [52.59, 29.65]]);
    expect(boundsOf([])).toBeNull();
  });
});

describe('what the map says to each viewer', () => {
  it('says "you" to the driver and "the driver" to the others', () => {
    expect(pickupHeadline('driver', data.pickup!)).toBe(`فاصلهٔ شما تا مبدأ: ${faNumber(7)} کیلومتر، حدود ${faNumber(11)} دقیقه`);
    expect(pickupHeadline('passenger', data.pickup!)).toContain('فاصلهٔ راننده تا مبدأ');
    expect(driverDotLabel('driver')).toBe('موقعیت شما');
    expect(driverDotLabel('manager')).toBe('موقعیت راننده');
    expect(pickupRoadLabel('driver')).toBe('مسیر شما تا مبدأ');
    expect(pickupRoadLabel('passenger')).toBe('مسیر راننده تا مبدأ');
  });
});

