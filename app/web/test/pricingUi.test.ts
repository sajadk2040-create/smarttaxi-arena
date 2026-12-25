import { describe, expect, it } from 'vitest';
import { formatJalaliDateTime } from '../src/jalali';
import { kmToMeters, multipliersToText, parseDecimal, parseMultipliers, parseWholeNumber, policyPhase, scheduledStartIso } from '../src/pricingUi';

describe('number parsing', () => {
  it('accepts Persian and Latin digits and thousands separators', () => {
    expect(parseWholeNumber('۱۲۰٬۰۰۰')).toBe(120000);
    expect(parseWholeNumber('120,000')).toBe(120000);
    expect(parseWholeNumber(' 50000 ')).toBe(50000);
    expect(parseWholeNumber('')).toBeNull();
    expect(parseWholeNumber('12.5')).toBeNull();
    expect(parseWholeNumber('-3')).toBeNull();
  });
  it('decimals', () => {
    expect(parseDecimal('5.5')).toBe(5.5);
    expect(parseDecimal('۵٫۵')).toBe(5.5);
    expect(parseDecimal('abc')).toBeNull();
    expect(parseDecimal('')).toBeNull();
  });
  it('km to meters rounds', () => {
    expect(kmToMeters(5.5)).toBe(5500);
    expect(kmToMeters(0.0004)).toBe(0);
  });
});

describe('parseMultipliers', () => {
  it('parses lines', () => {
    expect(parseMultipliers('VIP=1.5\nEconomy: ۱')).toEqual({ ok: true, value: { VIP: 1.5, Economy: 1 } });
    expect(parseMultipliers('')).toEqual({ ok: true, value: {} });
  });
  it('rejects bad lines, out-of-range factors and duplicates', () => {
    expect(parseMultipliers('VIP').ok).toBe(false);
    expect(parseMultipliers('VIP=0').ok).toBe(false);
    expect(parseMultipliers('VIP=11').ok).toBe(false);
    expect(parseMultipliers('A=1\nA=2').ok).toBe(false);
  });
  it('round-trips through text', () => {
    expect(multipliersToText({ VIP: 1.5, X: 2 })).toBe('VIP=1.5\nX=2');
  });
});

describe('policyPhase', () => {
  const now = new Date('2030-01-10T00:00:00Z');
  it('current, scheduled, ended', () => {
    expect(policyPhase('2030-01-01T00:00:00Z', null, now)).toBe('current');
    expect(policyPhase('2030-01-01T00:00:00Z', '2030-02-01T00:00:00Z', now)).toBe('current');
    expect(policyPhase('2030-02-01T00:00:00Z', null, now)).toBe('scheduled');
    expect(policyPhase('2029-01-01T00:00:00Z', '2030-01-05T00:00:00Z', now)).toBe('ended');
  });
});

describe('dates', () => {
  it('scheduled start is midnight Tehran', () => {
    expect(scheduledStartIso('2030-01-10')).toBe('2030-01-10T00:00:00+03:30');
    expect(new Date(scheduledStartIso('2030-01-10')).toISOString()).toBe('2030-01-09T20:30:00.000Z');
  });
  it('formats date-times in Tehran time, Jalali', () => {
    expect(formatJalaliDateTime('2026-11-30T20:30:00Z')).toBe('۱۰ آذر ۱۴۰۵، ۰۰:۰۰');
    expect(formatJalaliDateTime('2026-11-30T11:00:00Z')).toBe('۹ آذر ۱۴۰۵، ۱۴:۳۰');
    expect(formatJalaliDateTime('nope')).toBe('nope');
  });
});
