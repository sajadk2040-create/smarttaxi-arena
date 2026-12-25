import { describe, expect, it } from 'vitest';
import { fetchRoute, haversineMeters, parseOsrm, plausibleClaim, resolveRoute, routerConfig, sanityNote } from '../src/modules/trips/routing';

const A = { lat: 29.6, lng: 52.5 };
const B = { lat: 29.7, lng: 52.5 }; // ~11.1 km straight
const on = { url: 'http://router.test', timeoutMs: 1000 };
const ok = (distance: number, duration: number) => async () => ({ ok: true, json: async () => ({ code: 'Ok', routes: [{ distance, duration }] }) });

describe('routerConfig', () => {
  it('is off unless ROUTER_URL is set, and trims a trailing slash', () => {
    expect(routerConfig({}).url).toBeNull();
    expect(routerConfig({ ROUTER_URL: '  ' }).url).toBeNull();
    expect(routerConfig({ ROUTER_URL: 'http://osrm:5000/' }).url).toBe('http://osrm:5000');
  });
  it('keeps the timeout in a sane range', () => {
    expect(routerConfig({ ROUTER_TIMEOUT_MS: '5000' }).timeoutMs).toBe(5000);
    expect(routerConfig({ ROUTER_TIMEOUT_MS: '5' }).timeoutMs).toBe(3000);
  });
});

describe('parseOsrm', () => {
  it('reads a good route and refuses everything else', () => {
    expect(parseOsrm({ code: 'Ok', routes: [{ distance: 1234.6, duration: 200.2 }] })).toEqual({ distanceMeters: 1235, durationSeconds: 200 });
    expect(parseOsrm({ code: 'NoRoute', routes: [] })).toBeNull();
    expect(parseOsrm({ code: 'Ok', routes: [{ distance: 0, duration: 10 }] })).toBeNull();
    expect(parseOsrm({ code: 'Ok', routes: [{ distance: 'x', duration: 10 }] })).toBeNull();
    expect(parseOsrm(null)).toBeNull();
  });
});

describe('haversine, sanity and plausibility', () => {
  it('0.1 degree of latitude is about 11.1 km', () => {
    const d = haversineMeters(A, B);
    expect(d).toBeGreaterThan(11000);
    expect(d).toBeLessThan(11200);
  });
  it('says nothing when the claim is within 25%, and speaks when it is not', () => {
    expect(sanityNote(5000, 5200)).toBeNull();
    expect(sanityNote(2000, 5000)).toContain('کمتر');
    expect(sanityNote(9000, 5000)).toContain('بیشتر');
    expect(sanityNote(0, 5000)).toBeNull();
  });
  it('a road cannot be shorter than the crow flies, nor absurdly longer', () => {
    expect(plausibleClaim(5000, 11100)).toBe(false);
    expect(plausibleClaim(13000, 11100)).toBe(true);
    expect(plausibleClaim(90000, 11100)).toBe(false);
  });
});

describe('fetchRoute', () => {
  it('never throws: a failing, refusing or garbage router is null', async () => {
    expect(await fetchRoute(on, A, B, async () => { throw new Error('down'); })).toBeNull();
    expect(await fetchRoute(on, A, B, async () => ({ ok: false, json: async () => ({}) }))).toBeNull();
    expect(await fetchRoute(on, A, B, async () => ({ ok: true, json: async () => { throw new Error('bad json'); } }))).toBeNull();
    expect(await fetchRoute({ url: null, timeoutMs: 1000 }, A, B)).toBeNull();
  });
  it('asks for lng,lat order', async () => {
    let seen = '';
    await fetchRoute(on, A, B, async (url) => { seen = url; return { ok: true, json: async () => ({}) }; });
    expect(seen).toContain('/route/v1/driving/52.500000,29.600000;52.500000,29.700000');
  });
});

describe('resolveRoute', () => {
  const input = { origin: A, destination: B, claimedMeters: 5000, claimedMinutes: 9 };
  it('routing off: the claim is used unchanged, as before', async () => {
    const r = await resolveRoute(input, { url: null, timeoutMs: 1000 });
    expect(r).toMatchObject({ distanceMeters: 5000, durationMinutes: 9, source: 'CLIENT', exact: false, note: null });
  });
  it('the router decides the price distance, and a wrong claim is reported', async () => {
    const r = await resolveRoute(input, on, ok(14000, 1500));
    expect(r).toMatchObject({ distanceMeters: 14000, durationMinutes: 25, source: 'ROUTER', exact: true, claimedMeters: 5000 });
    expect(r.note).toContain('کمتر');
  });
  it('an agreeing claim gets no note', async () => {
    const r = await resolveRoute({ ...input, claimedMeters: 13500 }, on, ok(14000, 1500));
    expect(r.note).toBeNull();
  });
  it('router down: a plausible claim is kept, an impossible one becomes a labelled straight-line estimate', async () => {
    const down = async () => { throw new Error('down'); };
    const kept = await resolveRoute({ ...input, claimedMeters: 14000 }, on, down);
    expect(kept).toMatchObject({ distanceMeters: 14000, source: 'CLIENT', exact: false });
    const est = await resolveRoute(input, on, down);
    expect(est.source).toBe('STRAIGHT_LINE');
    expect(est.exact).toBe(false);
    expect(est.distanceMeters).toBeGreaterThan(14500);
    expect(est.distanceMeters).toBeLessThan(15500);
    expect(est.note).toContain('تخمینی');
  });
});
