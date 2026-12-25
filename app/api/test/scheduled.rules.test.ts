import { describe, expect, it } from 'vitest';
import { canCancel } from '../src/modules/trips/rules';
import { checkScheduledFor, isDueForRelease, isOverdue } from '../src/modules/trips/scheduledRules';

const now = new Date('2026-12-05T10:00:00Z');
const at = (minutes: number) => new Date(now.getTime() + minutes * 60_000);

describe('checkScheduledFor', () => {
  it('needs a valid time', () => expect(checkScheduledFor('not a date', now)).toBe('invalid'));
  it('must be at least 30 minutes ahead', () => {
    expect(checkScheduledFor(at(29).toISOString(), now)).toBe('too_soon');
    expect(checkScheduledFor(at(-5).toISOString(), now)).toBe('too_soon');
    expect(checkScheduledFor(at(30).toISOString(), now)).toBe('ok');
  });
  it('at most 7 days ahead', () => {
    expect(checkScheduledFor(at(7 * 24 * 60).toISOString(), now)).toBe('ok');
    expect(checkScheduledFor(at(7 * 24 * 60 + 1).toISOString(), now)).toBe('too_far');
  });
});

describe('release and overdue', () => {
  it('goes to dispatch 15 minutes before the booked time', () => {
    expect(isDueForRelease(at(16), now)).toBe(false);
    expect(isDueForRelease(at(15), now)).toBe(true);
    expect(isDueForRelease(at(-3), now)).toBe(true);
  });
  it('is overdue 30 minutes after the booked time', () => {
    expect(isOverdue(at(-30), now)).toBe(false);
    expect(isOverdue(at(-31), now)).toBe(true);
    expect(isOverdue(at(5), now)).toBe(false);
  });
});

describe('cancelling a booking', () => {
  it('both the passenger and a manager may drop it', () => {
    expect(canCancel('SCHEDULED', 'passenger')).toBe(true);
    expect(canCancel('SCHEDULED', 'manager')).toBe(true);
  });
});
