import { describe, expect, it } from 'vitest';
import { haversineMeters, judgeFix, type Fix } from '../src/modules/trips/trackRules';

const t0 = new Date('2026-11-30T10:00:00Z');
const at = (s: number) => new Date(t0.getTime() + s * 1000);
const fix = (lat: number, lng: number, s: number): Fix => ({ lat, lng, at: at(s) });

describe('haversineMeters', () => {
  it('0.01 degree of latitude is about 1112 m', () => {
    const d = haversineMeters({ lat: 29.5, lng: 52.5 }, { lat: 29.51, lng: 52.5 });
    expect(d).toBeGreaterThan(1105);
    expect(d).toBeLessThan(1120);
  });
});

describe('judgeFix', () => {
  const prev = fix(29.5, 52.5, 0);
  it('the first fix starts the track', () => {
    expect(judgeFix(null, fix(29.5, 52.5, 0), 10)).toEqual({ accepted: true, segmentMeters: 0 });
  });
  it('a normal move adds its length', () => {
    const r = judgeFix(prev, fix(29.51, 52.5, 120), 10);
    expect(r.accepted).toBe(true);
    if (r.accepted) expect(r.segmentMeters).toBeGreaterThan(1105);
  });
  it('rejects inaccurate fixes', () => {
    expect(judgeFix(prev, fix(29.51, 52.5, 120), 500)).toEqual({ accepted: false, reason: 'inaccurate' });
    expect(judgeFix(null, fix(29.5, 52.5, 0), 101)).toEqual({ accepted: false, reason: 'inaccurate' });
  });
  it('rejects points that are out of order, too soon, too close or too fast', () => {
    expect(judgeFix(prev, fix(29.51, 52.5, -5), null)).toEqual({ accepted: false, reason: 'out_of_order' });
    expect(judgeFix(prev, fix(29.51, 52.5, 1), null)).toEqual({ accepted: false, reason: 'too_soon' });
    expect(judgeFix(prev, fix(29.50001, 52.5, 30), null)).toEqual({ accepted: false, reason: 'too_close' });
    expect(judgeFix(prev, fix(30.5, 52.5, 120), null)).toEqual({ accepted: false, reason: 'too_fast' });
  });
  it('accuracy is optional', () => {
    expect(judgeFix(prev, fix(29.51, 52.5, 120), null).accepted).toBe(true);
  });
});
