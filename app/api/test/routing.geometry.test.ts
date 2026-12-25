import { describe, expect, it } from 'vitest';
import { fetchLeg, parseOsrmGeometry, thinCoordinates, type RouterConfig } from '../src/modules/trips/routing';

const line = (...pts: [number, number][]) => ({ type: 'LineString', coordinates: pts });
const cfg: RouterConfig = { url: 'http://osrm:5000', timeoutMs: 1000 };
const A = { lat: 29.6, lng: 52.5 };
const B = { lat: 29.65, lng: 52.55 };

describe('parseOsrmGeometry', () => {
  it('takes the shortest of the alternatives, not the fastest', () => {
    const r = parseOsrmGeometry({
      code: 'Ok',
      routes: [
        { distance: 9000, duration: 600, geometry: line([52.5, 29.6], [52.52, 29.62], [52.55, 29.65]) },
        { distance: 7000, duration: 800, geometry: line([52.5, 29.6], [52.55, 29.65]) },
      ],
    });
    expect(r).toEqual({ distanceMeters: 7000, durationSeconds: 800, coordinates: [[52.5, 29.6], [52.55, 29.65]] });
  });
  it('ignores routes without a usable line, and answers null when none is left', () => {
    expect(parseOsrmGeometry({ code: 'Ok', routes: [{ distance: 5000, duration: 100 }] })).toBeNull();
    expect(parseOsrmGeometry({ code: 'Ok', routes: [{ distance: 5000, duration: 100, geometry: line([1, 2]) }] })).toBeNull();
    expect(parseOsrmGeometry({ code: 'Ok', routes: [{ distance: 0, duration: 100, geometry: line([1, 2], [3, 4]) }] })).toBeNull();
    expect(parseOsrmGeometry({ code: 'NoRoute', routes: [] })).toBeNull();
    expect(parseOsrmGeometry(null)).toBeNull();
  });
});

describe('thinCoordinates', () => {
  it('keeps short lines, and thins long ones keeping both ends', () => {
    const short: [number, number][] = [[0, 0], [1, 1]];
    expect(thinCoordinates(short)).toBe(short);
    const long: [number, number][] = Array.from({ length: 5000 }, (_, i) => [i, i]);
    const t = thinCoordinates(long, 1200);
    expect(t).toHaveLength(1200);
    expect(t[0]).toEqual([0, 0]);
    expect(t[t.length - 1]).toEqual([4999, 4999]);
  });
});

describe('fetchLeg', () => {
  it('uses the router line when it answers', async () => {
    let asked = '';
    const leg = await fetchLeg(cfg, A, B, async (url) => {
      asked = url;
      return { ok: true, json: async () => ({ code: 'Ok', routes: [{ distance: 8123, duration: 610, geometry: line([52.5, 29.6], [52.55, 29.65]) }] }) };
    });
    expect(leg).toMatchObject({ distanceMeters: 8123, durationMinutes: 11, source: 'ROUTER' });
    expect(asked).toContain('/route/v1/driving/52.500000,29.600000;52.550000,29.650000');
    expect(asked).toContain('geometries=geojson');
    expect(asked).toContain('alternatives=3');
  });
  it('falls back to a straight line, and says so, with no router or a broken one', async () => {
    const none = await fetchLeg({ url: null, timeoutMs: 1000 }, A, B);
    expect(none.source).toBe('STRAIGHT_LINE');
    expect(none.coordinates).toEqual([[52.5, 29.6], [52.55, 29.65]]);
    expect(none.distanceMeters).toBeGreaterThan(0);
    const down = await fetchLeg(cfg, A, B, async () => {
      throw new Error('offline');
    });
    expect(down.source).toBe('STRAIGHT_LINE');
    const bad = await fetchLeg(cfg, A, B, async () => ({ ok: false, json: async () => ({}) }));
    expect(bad.source).toBe('STRAIGHT_LINE');
  });
});
