import { describe, expect, it } from 'vitest';
import { completionRate, parseRange, tehranToday } from '../src/modules/trips/reportRules';

describe('tehranToday', () => {
  it('is UTC+3:30', () => {
    expect(tehranToday(new Date('2026-11-28T10:00:00Z'))).toBe('2026-11-28');
    expect(tehranToday(new Date('2026-11-28T20:45:00Z'))).toBe('2026-11-29');
  });
});

describe('parseRange', () => {
  const now = new Date('2026-12-01T10:00:00Z');
  it('defaults to the last 7 days ending today', () => {
    expect(parseRange(undefined, undefined, now)).toEqual({ from: '2026-11-25', to: '2026-12-01' });
  });
  it('accepts a valid period', () => {
    expect(parseRange('2026-11-01', '2026-11-30', now)).toEqual({ from: '2026-11-01', to: '2026-11-30' });
    expect(parseRange('2026-11-30', '2026-11-30', now)).toEqual({ from: '2026-11-30', to: '2026-11-30' });
  });
  it('refuses bad dates, reversed and over-long periods', () => {
    expect(parseRange('2026-13-01', '2026-12-01', now)).toBeNull();
    expect(parseRange('2026-02-30', '2026-03-05', now)).toBeNull();
    expect(parseRange('hello', undefined, now)).toBeNull();
    expect(parseRange('2026-12-02', '2026-12-01', now)).toBeNull();
    expect(parseRange('2026-01-01', '2026-12-01', now)).toBeNull();
  });
  it('93 days is the limit', () => {
    expect(parseRange('2026-09-01', '2026-12-02', now)).toEqual({ from: '2026-09-01', to: '2026-12-02' });
    expect(parseRange('2026-08-31', '2026-12-02', now)).toBeNull();
  });
});

describe('completionRate', () => {
  it('one decimal, zero when nothing was requested', () => {
    expect(completionRate(2, 4)).toBe(50);
    expect(completionRate(1, 3)).toBe(33.3);
    expect(completionRate(0, 0)).toBe(0);
  });
});
