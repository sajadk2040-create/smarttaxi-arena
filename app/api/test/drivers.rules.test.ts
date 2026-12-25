import { describe, expect, it } from 'vitest';
import { isDateValid, isExpired, nextStatus, normalizePlate, todayIso } from '../src/modules/drivers/rules';

describe('nextStatus', () => {
  it('approve from PENDING or SUSPENDED only', () => {
    expect(nextStatus('PENDING', 'approve')).toBe('APPROVED');
    expect(nextStatus('SUSPENDED', 'approve')).toBe('APPROVED');
    expect(nextStatus('APPROVED', 'approve')).toBeNull();
    expect(nextStatus('REJECTED', 'approve')).toBeNull();
  });
  it('reject only from PENDING', () => {
    expect(nextStatus('PENDING', 'reject')).toBe('REJECTED');
    expect(nextStatus('APPROVED', 'reject')).toBeNull();
  });
  it('suspend only from APPROVED', () => {
    expect(nextStatus('APPROVED', 'suspend')).toBe('SUSPENDED');
    expect(nextStatus('PENDING', 'suspend')).toBeNull();
  });
});

describe('dates', () => {
  it('validates real calendar dates', () => {
    expect(isDateValid('2030-02-28')).toBe(true);
    expect(isDateValid('2028-02-29')).toBe(true);
    expect(isDateValid('2030-02-29')).toBe(false);
    expect(isDateValid('2030-13-01')).toBe(false);
    expect(isDateValid('2030-1-1')).toBe(false);
    expect(isDateValid('hello')).toBe(false);
  });
  it('a document is valid through its expiry day', () => {
    expect(isExpired('2030-01-01', '2030-01-01')).toBe(false);
    expect(isExpired('2029-12-31', '2030-01-01')).toBe(true);
  });
  it('todayIso is a YYYY-MM-DD string', () => {
    expect(todayIso()).toMatch(/^\d{4}-\d{2}-\d{2}$/);
  });
  it('todayIso uses Tehran time', () => {
    // 21:00 UTC is already the next day in Tehran (UTC+3:30)
    expect(todayIso(new Date('2030-06-01T21:00:00Z'))).toBe('2030-06-02');
  });
});

describe('normalizePlate', () => {
  it('trims, collapses spaces and upper-cases', () => {
    expect(normalizePlate('  12 ب  345  ')).toBe('12 ب 345');
    expect(normalizePlate('ab 12')).toBe('AB 12');
  });
});
