import { describe, expect, it } from 'vitest';
import type { TripEtaView } from '../src/api';
import { etaHeadline, etaSteps, roundPosition, stopEtaText } from '../src/etaUi';
import { faNumber } from '../src/pricingUi';

type InRound = Extract<TripEtaView, { inRound: true }>;
const second: InRound = {
  inRound: true, located: true, approximate: false, position: 2, parcels: 2,
  pickup: { done: false, etaMinutes: 12 }, dropoff: { etaMinutes: 26 },
  ahead: [
    { kind: 'PICKUP', mine: false, etaMinutes: 5, travelMinutes: 5, serviceMinutes: 3 },
    { kind: 'PICKUP', mine: true, etaMinutes: 12, travelMinutes: 4, serviceMinutes: 3 },
  ],
};

describe('etaHeadline', () => {
  it('says when the driver reaches the pickup, then when the parcel reaches its destination', () => {
    expect(etaHeadline(second, true)).toBe(`راننده حدود ${faNumber(12)} دقیقه دیگر به مبدأ شما می‌رسد`);
    expect(etaHeadline(second, false)).toContain('به شما می‌رسد');
    const later: InRound = { ...second, pickup: { done: true, etaMinutes: null } };
    expect(etaHeadline(later, true)).toBe(`بسته حدود ${faNumber(26)} دقیقه دیگر به مقصد می‌رسد`);
  });
  it('marks an estimate, and says what is missing when the driver position is unknown', () => {
    expect(etaHeadline({ ...second, approximate: true }, true)).toContain('(تقریبی)');
    expect(etaHeadline({ ...second, located: false }, true)).toContain('پس از ثبت موقعیت راننده');
  });
});

describe('etaSteps', () => {
  it('the second sender: the way to the first pickup, the hand-over, the way to their own', () => {
    expect(etaSteps(second)).toEqual([
      `رسیدن به مبدأ بستهٔ قبلی: ${faNumber(5)} دقیقه`,
      `بارگیری بستهٔ قبلی: ${faNumber(3)} دقیقه`,
      `رسیدن به مبدأ شما: ${faNumber(4)} دقیقه`,
    ]);
  });
  it('nothing to list for the first sender, or without the position of the driver', () => {
    expect(etaSteps({ ...second, ahead: [second.ahead[1]] })).toEqual([]);
    expect(etaSteps({ ...second, located: false })).toEqual([]);
  });
});

describe('small texts', () => {
  it('the place in the round and the time of a stop', () => {
    expect(roundPosition(second)).toBe(`بستهٔ ${faNumber(2)} از ${faNumber(2)} بستهٔ راننده`);
    expect(roundPosition({ ...second, parcels: 1, position: 1 })).toBe('');
    expect(stopEtaText(7)).toBe(`حدود ${faNumber(7)} دقیقه`);
    expect(stopEtaText(null)).toBe('');
    expect(stopEtaText(undefined)).toBe('');
  });
});
