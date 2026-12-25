/**
 * Fare calculation, ported from the legacy Apps Script quote (07_Trip_Pricing.js).
 * Order of operations (kept identical): base + distance + time + stops
 *   -> x vehicle multiplier -> minimum fare -> discount (never below the minimum) -> round to unit.
 * All money is whole rials. The components always add up exactly to the total.
 */
export type PricingPolicy = {
  baseFare: number;
  perKm: number;
  perMinute: number;
  minimumFare: number;
  stopFee: number;
  roundingUnit: number;
  discountEnabled: boolean;
  vehicleMultipliers: Record<string, number>;
};

export type FareInput = {
  distanceMeters: number;
  durationMinutes: number;
  stopCount?: number;
  vehicleType?: string;
  /** Internal use only (campaigns); the public estimate never passes it. */
  discountRial?: number;
};

export type FareComponent = { code: string; title: string; quantity: number; unitPrice: number; amount: number };
export type FareQuote = { components: FareComponent[]; total: number };

export type FareErrorCode = 'invalid_distance' | 'invalid_duration' | 'invalid_stops' | 'invalid_discount' | 'invalid_policy';

export class FareError extends Error {
  code: FareErrorCode;
  constructor(code: FareErrorCode) {
    super(code);
    this.code = code;
  }
}

export const LIMITS = { maxDistanceMeters: 1_000_000, maxDurationMinutes: 1440, maxStops: 50 };

const round = (n: number) => Math.round(n);

export function calculateFare(policy: PricingPolicy, input: FareInput): FareQuote {
  const distanceMeters = Number(input.distanceMeters);
  const durationMinutes = Number(input.durationMinutes);
  const stopCount = input.stopCount ?? 0;
  const discountRial = input.discountRial ?? 0;

  if (!Number.isFinite(distanceMeters) || distanceMeters < 0 || distanceMeters > LIMITS.maxDistanceMeters) throw new FareError('invalid_distance');
  if (!Number.isFinite(durationMinutes) || durationMinutes < 0 || durationMinutes > LIMITS.maxDurationMinutes) throw new FareError('invalid_duration');
  if (!Number.isInteger(stopCount) || stopCount < 0 || stopCount > LIMITS.maxStops) throw new FareError('invalid_stops');
  if (!Number.isFinite(discountRial) || discountRial < 0) throw new FareError('invalid_discount');

  const mult = input.vehicleType !== undefined && input.vehicleType in policy.vehicleMultipliers ? policy.vehicleMultipliers[input.vehicleType] : 1;
  const rates = [policy.baseFare, policy.perKm, policy.perMinute, policy.minimumFare, policy.stopFee, policy.roundingUnit, mult];
  if (rates.some((v) => !Number.isFinite(v) || v < 0) || mult <= 0 || policy.roundingUnit <= 0) throw new FareError('invalid_policy');

  const distanceKm = distanceMeters / 1000;
  const base = round(policy.baseFare);
  const distance = round(distanceKm * policy.perKm);
  const duration = round(durationMinutes * policy.perMinute);
  const stops = round(stopCount * policy.stopFee);
  const minimum = round(policy.minimumFare);

  const raw = base + distance + duration + stops;
  const afterMultiplier = round(raw * mult);
  const beforeDiscount = Math.max(minimum, afterMultiplier);
  const minimumAdjustment = beforeDiscount - afterMultiplier;

  const maxDiscount = Math.max(0, beforeDiscount - minimum);
  const discount = policy.discountEnabled ? Math.min(round(discountRial), maxDiscount) : 0;

  const beforeRounding = beforeDiscount - discount;
  const total = Math.max(minimum, round(Math.round(beforeRounding / policy.roundingUnit) * policy.roundingUnit));

  const components: FareComponent[] = [
    { code: 'BASE_FARE', title: 'کرایه پایه', quantity: 1, unitPrice: base, amount: base },
    { code: 'DISTANCE', title: 'هزینه مسافت', quantity: distanceKm, unitPrice: policy.perKm, amount: distance },
    { code: 'DURATION', title: 'هزینه زمان', quantity: durationMinutes, unitPrice: policy.perMinute, amount: duration },
    { code: 'STOPS', title: 'هزینه توقف‌ها', quantity: stopCount, unitPrice: policy.stopFee, amount: stops },
    { code: 'VEHICLE_MULTIPLIER', title: 'ضریب نوع وسیله', quantity: mult, unitPrice: 1, amount: afterMultiplier - raw },
    { code: 'MINIMUM_FARE_ADJUSTMENT', title: 'تعدیل حداقل کرایه', quantity: 1, unitPrice: 1, amount: minimumAdjustment },
    { code: 'DISCOUNT', title: 'تخفیف', quantity: 1, unitPrice: 0 - discount, amount: 0 - discount },
    { code: 'ROUNDING', title: 'تعدیل گرد کردن مبلغ', quantity: 1, unitPrice: 1, amount: total - beforeRounding },
  ];

  if (components.reduce((s, c) => s + c.amount, 0) !== total) throw new FareError('invalid_policy'); // unreachable: invariant guard
  return { components, total };
}
