import type { TripEtaView } from './api';
import { faNumber } from './pricingUi';

type InRound = Extract<TripEtaView, { inRound: true }>;

const min = (m: number) => `${faNumber(m)} دقیقه`;

/** The one line over the times: when the driver reaches this sender (or this parcel reaches its destination). */
export function etaHeadline(v: InRound, isDelivery: boolean): string {
  if (!v.located) return 'زمان رسیدن پس از ثبت موقعیت راننده نمایش داده می‌شود';
  const t = v.pickup.done ? v.dropoff.etaMinutes : v.pickup.etaMinutes;
  if (t === null) return '';
  const approx = v.approximate ? ' (تقریبی)' : '';
  if (v.pickup.done) return `${isDelivery ? 'بسته' : 'سفر'} حدود ${min(t)} دیگر به مقصد می‌رسد${approx}`;
  return `راننده حدود ${min(t)} دیگر ${isDelivery ? 'به مبدأ شما می‌رسد' : 'به شما می‌رسد'}${approx}`;
}

/**
 * What the driver does before reaching this trip, as lines of time ("reach the earlier parcel's pickup, hand over, reach yours").
 * Only for a round of several parcels; nothing about where the other stops are.
 */
export function etaSteps(v: InRound): string[] {
  if (!v.located || v.ahead.length <= 1) return [];
  const lines: string[] = [];
  for (const a of v.ahead) {
    const pick = a.kind === 'PICKUP';
    if (a.travelMinutes !== null) lines.push(`رسیدن به ${pick ? 'مبدأ' : 'مقصد'} ${a.mine ? 'شما' : pick ? 'بستهٔ قبلی' : 'بستهٔ قبلی'}: ${min(a.travelMinutes)}`);
    if (!a.mine) lines.push(`${pick ? 'بارگیری بستهٔ قبلی' : 'تحویل بستهٔ قبلی'}: ${min(a.serviceMinutes)}`);
  }
  return lines;
}

/** The place of this parcel in the round, when there are several: "بستهٔ ۲ از ۳". */
export const roundPosition = (v: InRound): string => (v.parcels > 1 ? `بستهٔ ${faNumber(v.position)} از ${faNumber(v.parcels)} بستهٔ راننده` : '');

export const stopEtaText = (m: number | null | undefined): string => (m === null || m === undefined ? '' : `حدود ${min(m)}`);
