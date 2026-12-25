import { describe, expect, it } from 'vitest';
import { driverShown, firstName, isTokenShape, linkOpen, locationShown, makeLimiter, newRecipientToken, trackUrl } from '../src/modules/trips/trackPublicRules';

const H = 3_600_000;

describe('the recipient token', () => {
  it('is 22 random URL-safe characters, never the same twice', () => {
    const a = newRecipientToken();
    expect(a).toMatch(/^[A-Za-z0-9_-]{22}$/);
    expect(newRecipientToken()).not.toBe(a);
    expect(isTokenShape(a)).toBe(true);
    for (const bad of ['', 'abc', 'x'.repeat(19), 'x'.repeat(25), 'a b'.padEnd(22, 'c'), '../../etc/passwd/aaaa']) expect(isTokenShape(bad)).toBe(false);
  });
});

describe('when the link works', () => {
  const now = Date.UTC(2026, 11, 11, 12, 0, 0);
  it('while the trip is on, and for a day after it ended', () => {
    for (const s of ['REQUESTED', 'ASSIGNED', 'ACCEPTED', 'ARRIVED', 'ON_TRIP']) expect(linkOpen(s, null, now)).toBe(true);
    expect(linkOpen('COMPLETED', new Date(now - 23 * H), now)).toBe(true);
    expect(linkOpen('CANCELLED', new Date(now - 25 * H), now)).toBe(false);
    expect(linkOpen('COMPLETED', null, now)).toBe(false);
  });
});

describe('what the recipient may see', () => {
  it('the driver once the trip is taken, the position only while the parcel is on board', () => {
    expect(driverShown('REQUESTED')).toBe(false);
    expect(driverShown('ASSIGNED')).toBe(false);
    expect(driverShown('ACCEPTED')).toBe(true);
    expect(locationShown('ACCEPTED')).toBe(false);
    expect(locationShown('ARRIVED')).toBe(false);
    expect(locationShown('ON_TRIP')).toBe(true);
    expect(locationShown('COMPLETED')).toBe(false);
  });
  it('only a first name', () => {
    expect(firstName('علی رضایی')).toBe('علی');
    expect(firstName('  مریم ')).toBe('مریم');
    expect(firstName('')).toBe('');
  });
});

describe('trackUrl', () => {
  it('needs the public address of the site', () => {
    expect(trackUrl('https://taxi.example.ir/', 'TOK')).toBe('https://taxi.example.ir/t/TOK');
    expect(trackUrl('https://taxi.example.ir', 'TOK')).toBe('https://taxi.example.ir/t/TOK');
    expect(trackUrl(undefined, 'TOK')).toBeNull();
    expect(trackUrl('  ', 'TOK')).toBeNull();
  });
});

describe('makeLimiter', () => {
  it('allows `max` asks per window for each key, then again after the window', () => {
    let t = 0;
    const ok = makeLimiter(3, 1000, () => t);
    expect([ok('a'), ok('a'), ok('a'), ok('a')]).toEqual([true, true, true, false]);
    expect(ok('b')).toBe(true); // another key is separate
    t = 1001;
    expect(ok('a')).toBe(true);
  });
});
