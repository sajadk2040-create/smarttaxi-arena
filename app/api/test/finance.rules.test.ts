import { describe, expect, it } from 'vitest';
import { commissionOf, settlementEntries, type Entry } from '../src/modules/trips/financeRules';

const sum = (e: Entry[]) => e.reduce((s, x) => s + x.amount, 0);
const base = { passengerId: 'p', driverUserId: 'd' };

describe('commissionOf (basis points, rounded down once)', () => {
  it('10% of 230000', () => expect(commissionOf(230000, 1000)).toBe(23000));
  it('fractions of a percent', () => expect(commissionOf(230000, 750)).toBe(17250));
  it('rounds down', () => expect(commissionOf(1005, 1000)).toBe(100));
  it('zero rate, zero fare', () => {
    expect(commissionOf(230000, 0)).toBe(0);
    expect(commissionOf(0, 1000)).toBe(0);
  });
});

describe('settlementEntries', () => {
  it('wallet trip: passenger pays, driver earns the rest, platform keeps the commission', () => {
    const e = settlementEntries({ ...base, fare: 230000, method: 'ONLINE', bps: 1000 });
    expect(e).toEqual([
      { account: 'USER', userId: 'p', kind: 'TRIP_PAYMENT', amount: -230000 },
      { account: 'USER', userId: 'd', kind: 'TRIP_EARNING', amount: 207000 },
      { account: 'PLATFORM', userId: null, kind: 'COMMISSION', amount: 23000 },
    ]);
    expect(sum(e)).toBe(0);
  });
  it('cash trip: only the commission moves; the driver owes it', () => {
    const e = settlementEntries({ ...base, fare: 230000, method: 'CASH', bps: 1000 });
    expect(e).toEqual([
      { account: 'USER', userId: 'd', kind: 'COMMISSION_DUE', amount: -23000 },
      { account: 'PLATFORM', userId: null, kind: 'COMMISSION', amount: 23000 },
    ]);
    expect(sum(e)).toBe(0);
  });
  it('no commission: wallet trip is a plain transfer, a cash trip moves nothing', () => {
    expect(settlementEntries({ ...base, fare: 100000, method: 'ONLINE', bps: 0 }).map((x) => x.amount)).toEqual([-100000, 100000]);
    expect(settlementEntries({ ...base, fare: 100000, method: 'CASH', bps: 0 })).toEqual([]);
  });
  it('always adds up to zero, whatever the fare and rate', () => {
    for (let i = 0; i < 500; i++) {
      const fare = 1 + Math.floor(Math.random() * 5_000_000);
      const bps = Math.floor(Math.random() * 5001);
      for (const method of ['CASH', 'ONLINE'] as const) expect(sum(settlementEntries({ ...base, fare, method, bps }))).toBe(0);
    }
  });
});
