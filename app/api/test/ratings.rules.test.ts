import { describe, expect, it } from 'vitest';
import { RATING_WINDOW_HOURS, ratingWindowOpen } from '../src/modules/trips/ratingRules';

describe('ratingWindowOpen', () => {
  const now = new Date('2026-12-01T12:00:00Z');
  it('is open for 48 hours after the trip ended', () => {
    expect(RATING_WINDOW_HOURS).toBe(48);
    expect(ratingWindowOpen(new Date('2026-12-01T11:00:00Z'), now)).toBe(true);
    expect(ratingWindowOpen(new Date('2026-11-29T12:00:00Z'), now)).toBe(true);
    expect(ratingWindowOpen(new Date('2026-11-29T11:59:00Z'), now)).toBe(false);
  });
  it('is closed for a trip that has not ended', () => expect(ratingWindowOpen(null, now)).toBe(false));
});
