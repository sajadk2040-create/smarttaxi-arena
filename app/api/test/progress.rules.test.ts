import { describe, expect, it } from 'vitest';
import { nextProgress } from '../src/modules/trips/progressRules';

describe('nextProgress', () => {
  it('moves one step at a time', () => {
    expect(nextProgress('ACCEPTED', 'arrive')).toBe('ARRIVED');
    expect(nextProgress('ARRIVED', 'start')).toBe('ON_TRIP');
    expect(nextProgress('ON_TRIP', 'complete')).toBe('COMPLETED');
  });
  it('refuses skipping, repeating and finished trips', () => {
    expect(nextProgress('ASSIGNED', 'arrive')).toBeNull();
    expect(nextProgress('ACCEPTED', 'start')).toBeNull();
    expect(nextProgress('ARRIVED', 'complete')).toBeNull();
    expect(nextProgress('ARRIVED', 'arrive')).toBeNull();
    expect(nextProgress('COMPLETED', 'complete')).toBeNull();
    expect(nextProgress('CANCELLED', 'arrive')).toBeNull();
  });
});
