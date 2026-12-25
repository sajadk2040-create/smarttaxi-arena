import { describe, expect, it } from 'vitest';
import { formatJalali, isJalaliLeap, isoToJalali, jalaliMonthLength, jalaliToIso } from '../src/jalali';

describe('isoToJalali', () => {
  it('matches known Nowruz dates', () => {
    expect(isoToJalali('2024-03-20')).toEqual({ jy: 1403, jm: 1, jd: 1 });
    expect(isoToJalali('2025-03-21')).toEqual({ jy: 1404, jm: 1, jd: 1 });
    expect(isoToJalali('2026-03-21')).toEqual({ jy: 1405, jm: 1, jd: 1 });
  });
  it('knows the leap day of 1403', () => {
    expect(isoToJalali('2025-03-20')).toEqual({ jy: 1403, jm: 12, jd: 30 });
  });
  it('converts an ordinary date', () => {
    expect(isoToJalali('2026-11-30')).toEqual({ jy: 1405, jm: 9, jd: 9 });
  });
  it('rejects non-dates', () => {
    expect(isoToJalali('hello')).toBeNull();
  });
});

describe('jalaliToIso', () => {
  it('is the inverse of isoToJalali for every day in 2000-2060', () => {
    for (let t = Date.UTC(2000, 0, 1); t <= Date.UTC(2060, 11, 31); t += 86_400_000) {
      const iso = new Date(t).toISOString().slice(0, 10);
      const j = isoToJalali(iso)!;
      expect(jalaliToIso(j.jy, j.jm, j.jd)).toBe(iso);
    }
  });
  it('rejects days that do not exist', () => {
    expect(jalaliToIso(1405, 7, 31)).toBeNull(); // Mehr has 30 days
    expect(jalaliToIso(1404, 12, 30)).toBeNull(); // 1404 is not leap
    expect(jalaliToIso(1403, 12, 30)).toBe('2025-03-20');
    expect(jalaliToIso(1405, 13, 1)).toBeNull();
    expect(jalaliToIso(1405, 1, 0)).toBeNull();
  });
});

describe('month lengths', () => {
  it('31 / 30 / 29-30', () => {
    expect(jalaliMonthLength(1404, 6)).toBe(31);
    expect(jalaliMonthLength(1404, 7)).toBe(30);
    expect(jalaliMonthLength(1404, 12)).toBe(29);
    expect(jalaliMonthLength(1403, 12)).toBe(30);
    expect(isJalaliLeap(1403)).toBe(true);
    expect(isJalaliLeap(1404)).toBe(false);
  });
});

describe('formatJalali', () => {
  it('writes day, month name and year in Persian digits', () => {
    expect(formatJalali('2026-11-30')).toBe('۹ آذر ۱۴۰۵');
    expect(formatJalali('2026-03-21')).toBe('۱ فروردین ۱۴۰۵');
  });
  it('leaves other text alone', () => {
    expect(formatJalali('')).toBe('');
  });
});
