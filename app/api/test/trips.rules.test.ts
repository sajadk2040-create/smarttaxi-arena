import { describe, expect, it } from 'vitest';
import { ACTIVE_STATUSES, canCancel, tripCode, type TripStatus } from '../src/modules/trips/rules';

describe('canCancel', () => {
  it('a passenger may cancel until the driver has arrived', () => {
    expect(canCancel('REQUESTED', 'passenger')).toBe(true);
    expect(canCancel('ASSIGNED', 'passenger')).toBe(true);
    expect(canCancel('ACCEPTED', 'passenger')).toBe(true);
    expect(canCancel('ARRIVED', 'passenger')).toBe(false);
    expect(canCancel('ON_TRIP', 'passenger')).toBe(false);
  });
  it('a manager may cancel any trip still in progress', () => {
    for (const s of ACTIVE_STATUSES) expect(canCancel(s, 'manager')).toBe(true);
  });
  it('nobody cancels a finished trip', () => {
    const done: TripStatus[] = ['COMPLETED', 'CANCELLED'];
    for (const s of done) {
      expect(canCancel(s, 'passenger')).toBe(false);
      expect(canCancel(s, 'manager')).toBe(false);
    }
  });
});

describe('tripCode', () => {
  it('uses the Tehran date and six digits', () => {
    expect(tripCode(new Date('2026-11-30T12:00:00Z'), () => 123456)).toBe('TR-20261130-123456');
    expect(tripCode(new Date('2026-11-30T21:00:00Z'), () => 654321)).toBe('TR-20261201-654321'); // already the next day in Tehran
  });
  it('real codes have the expected shape', () => {
    expect(tripCode()).toMatch(/^TR-\d{8}-\d{6}$/);
  });
});
