import { describe, expect, it } from 'vitest';
import { calculateFare, FareError, type PricingPolicy } from '../src/modules/pricing/fare';

// the legacy test policy (TEST_PRICING_POLICY_001)
const policy: PricingPolicy = {
  baseFare: 50000, perKm: 12000, perMinute: 3000, minimumFare: 120000, stopFee: 20000,
  roundingUnit: 1000, discountEnabled: true, vehicleMultipliers: { VIP: 1.5 },
};
const amount = (q: ReturnType<typeof calculateFare>, code: string) => q.components.find((c) => c.code === code)!.amount;

describe('calculateFare', () => {
  it('adds base, distance, time and stops', () => {
    const q = calculateFare(policy, { distanceMeters: 5000, durationMinutes: 10, stopCount: 1 });
    expect(q.total).toBe(50000 + 60000 + 30000 + 20000);
    expect(amount(q, 'MINIMUM_FARE_ADJUSTMENT')).toBe(0);
  });

  it('lifts short trips to the minimum fare', () => {
    const q = calculateFare(policy, { distanceMeters: 1000, durationMinutes: 2 });
    expect(q.total).toBe(120000);
    expect(amount(q, 'MINIMUM_FARE_ADJUSTMENT')).toBe(120000 - (50000 + 12000 + 6000));
  });

  it('applies the vehicle multiplier; unknown types count as 1', () => {
    const vip = calculateFare(policy, { distanceMeters: 10000, durationMinutes: 20, vehicleType: 'VIP' });
    expect(vip.total).toBe(Math.round(((50000 + 120000 + 60000) * 1.5) / 1000) * 1000);
    const other = calculateFare(policy, { distanceMeters: 10000, durationMinutes: 20, vehicleType: 'NOPE' });
    expect(other.total).toBe(230000);
  });

  it('rounds to the unit and reports the adjustment', () => {
    const q = calculateFare(policy, { distanceMeters: 3300, durationMinutes: 7 }); // 50000+39600+21000=110600 -> min 120000
    expect(q.total).toBe(120000);
    const r = calculateFare(policy, { distanceMeters: 8330, durationMinutes: 9 }); // 50000+99960+27000 = 176960
    expect(r.total).toBe(177000);
    expect(amount(r, 'ROUNDING')).toBe(40);
  });

  it('a discount never takes the fare below the minimum', () => {
    const q = calculateFare(policy, { distanceMeters: 10000, durationMinutes: 20, discountRial: 500000 });
    expect(q.total).toBe(120000);
    expect(amount(q, 'DISCOUNT')).toBe(-(230000 - 120000));
    expect(calculateFare(policy, { distanceMeters: 10000, durationMinutes: 20, discountRial: 30000 }).total).toBe(200000);
  });

  it('ignores the discount when the policy disables it', () => {
    const q = calculateFare({ ...policy, discountEnabled: false }, { distanceMeters: 10000, durationMinutes: 20, discountRial: 30000 });
    expect(q.total).toBe(230000);
    expect(amount(q, 'DISCOUNT')).toBe(0);
  });

  it('components always add up to the total, whatever the input', () => {
    let seed = 12345;
    const rnd = () => ((seed = (seed * 1664525 + 1013904223) % 4294967296) / 4294967296);
    for (let i = 0; i < 500; i++) {
      const p: PricingPolicy = {
        ...policy,
        perKm: Math.round(rnd() * 30000), perMinute: Math.round(rnd() * 8000),
        roundingUnit: [1, 100, 1000, 5000][Math.floor(rnd() * 4)],
        vehicleMultipliers: { X: 0.5 + rnd() * 2 },
      };
      const q = calculateFare(p, {
        distanceMeters: Math.round(rnd() * 60000), durationMinutes: rnd() * 90, stopCount: Math.floor(rnd() * 4),
        vehicleType: rnd() > 0.5 ? 'X' : undefined, discountRial: Math.round(rnd() * 100000),
      });
      expect(q.components.reduce((s, c) => s + c.amount, 0)).toBe(q.total);
      expect(q.total).toBeGreaterThanOrEqual(p.minimumFare);
    }
  });

  it('rejects bad input and bad policies', () => {
    const code = (fn: () => unknown) => { try { fn(); } catch (e) { return (e as FareError).code; } return null; };
    expect(code(() => calculateFare(policy, { distanceMeters: -1, durationMinutes: 1 }))).toBe('invalid_distance');
    expect(code(() => calculateFare(policy, { distanceMeters: 2_000_000, durationMinutes: 1 }))).toBe('invalid_distance');
    expect(code(() => calculateFare(policy, { distanceMeters: 1, durationMinutes: 1441 }))).toBe('invalid_duration');
    expect(code(() => calculateFare(policy, { distanceMeters: 1, durationMinutes: 1, stopCount: 1.5 }))).toBe('invalid_stops');
    expect(code(() => calculateFare(policy, { distanceMeters: 1, durationMinutes: 1, discountRial: -5 }))).toBe('invalid_discount');
    expect(code(() => calculateFare({ ...policy, roundingUnit: 0 }, { distanceMeters: 1, durationMinutes: 1 }))).toBe('invalid_policy');
    expect(code(() => calculateFare({ ...policy, vehicleMultipliers: { VIP: 0 } }, { distanceMeters: 1, durationMinutes: 1, vehicleType: 'VIP' }))).toBe('invalid_policy');
  });
});
