import { describe, expect, it } from 'vitest';
import { DEBT_ISSUE, debtDays, debtIssueOf, debtOf, debtVerdict, settledAgainstDebt } from '../src/modules/trips/debtRules';

describe('debt', () => {
  it('only a negative balance is debt', () => {
    expect(debtOf(-500)).toBe(500);
    expect(debtOf(0)).toBe(0);
    expect(debtOf(300)).toBe(0);
  });
  it('no ceiling means never blocked', () => {
    expect(debtVerdict(-9_000_000, null).level).toBe('NONE');
    expect(debtIssueOf(-9_000_000, null)).toBeNull();
  });
  it('warns from 80% and blocks at the ceiling', () => {
    expect(debtVerdict(-700, 1000).level).toBe('NONE');
    expect(debtVerdict(-800, 1000).level).toBe('WARN');
    expect(debtVerdict(-999, 1000).level).toBe('WARN');
    expect(debtVerdict(-1000, 1000).level).toBe('BLOCKED');
    expect(debtVerdict(-1500, 1000)).toEqual({ debt: 1500, limit: 1000, level: 'BLOCKED' });
  });
  it('a ceiling of zero blocks any debt but not a clean wallet', () => {
    expect(debtVerdict(0, 0).level).toBe('NONE');
    expect(debtVerdict(100, 0).level).toBe('NONE');
    expect(debtVerdict(-1, 0).level).toBe('BLOCKED');
  });
  it('the blocking issue code', () => {
    expect(debtIssueOf(-1000, 1000)).toBe(DEBT_ISSUE);
    expect(debtIssueOf(-999, 1000)).toBeNull();
  });
});

describe('settledAgainstDebt', () => {
  it('is the part of a credit that lifted the balance out of the negative', () => {
    expect(settledAgainstDebt(207000, 184000)).toBe(23000); // debt 23 000, earned 207 000
    expect(settledAgainstDebt(100000, -50000)).toBe(100000); // still in debt: all of it went to the debt
    expect(settledAgainstDebt(100000, 400000)).toBe(0); // no debt before
  });
  it('is 0 for debits', () => {
    expect(settledAgainstDebt(-23000, -23000)).toBe(0);
    expect(settledAgainstDebt(0, -5)).toBe(0);
  });
});

describe('debt age', () => {
  it('counts Tehran calendar days, not 24-hour blocks', () => {
    // Tehran is UTC+03:30: 20:00 UTC is 23:30 there
    const since = new Date('2026-12-01T20:00:00Z'); // 23:30 on 1 Dec in Tehran
    expect(debtDays(since, new Date('2026-12-01T20:10:00Z'))).toBe(0);
    expect(debtDays(since, new Date('2026-12-01T20:40:00Z'))).toBe(1); // already 00:10 on 2 Dec in Tehran
    expect(debtDays(since, new Date('2026-12-04T10:00:00Z'))).toBe(3);
  });
  it('is never negative', () => {
    expect(debtDays(new Date('2026-12-05T00:00:00Z'), new Date('2026-12-01T00:00:00Z'))).toBe(0);
  });
});
