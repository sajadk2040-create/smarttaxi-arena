import { toLatinDigits } from './pricingUi';
import type { LngLat } from './geo';
import type { TripStatus } from './api';
import { toFaDigits } from './jalali';
import { faNumber } from './pricingUi';

export const tripStatusLabel: Record<TripStatus, string> = {
  SCHEDULED: 'رزرو‌شده',
  REQUESTED: 'در انتظار راننده',
  ASSIGNED: 'راننده در حال بررسی',
  ACCEPTED: 'راننده در راه است',
  ARRIVED: 'راننده رسیده است',
  ON_TRIP: 'در مسیر',
  COMPLETED: 'پایان‌یافته',
  CANCELLED: 'لغوشده',
};

export const isActiveStatus = (s: TripStatus) => s !== 'COMPLETED' && s !== 'CANCELLED';

/** Mirrors the server: a passenger may cancel until the driver has arrived. */
export const passengerCanCancel = (s: TripStatus) => s === 'SCHEDULED' || s === 'REQUESTED' || s === 'ASSIGNED' || s === 'ACCEPTED';

export function passengerHint(s: TripStatus): string {
  switch (s) {
    case 'SCHEDULED':
      return 'رزرو شما ثبت شد؛ کمی پیش از زمان رزرو برای یافتن راننده فعال می‌شود.';
    case 'REQUESTED':
      return 'درخواست شما ثبت شد و منتظر ارجاع به راننده است.';
    case 'ASSIGNED':
      return 'سفر به یک راننده پیشنهاد شده و منتظر پاسخ اوست.';
    case 'ACCEPTED':
      return 'راننده سفر را پذیرفت و به سمت شما می‌آید.';
    case 'ARRIVED':
      return 'راننده به مبدأ رسیده است.';
    case 'ON_TRIP':
      return 'سفر شما در جریان است.';
    case 'COMPLETED':
      return 'سفر به پایان رسید. کرایهٔ نهایی را در زیر ببینید.';
    default:
      return 'این سفر لغو شد.';
  }
}

const EVENTS: Record<string, string> = {
  TRIP_REQUESTED: 'درخواست ثبت شد',
  TRIP_SCHEDULED: 'رزرو ثبت شد',
  TRIP_RELEASED: 'رزرو فعال شد و در انتظار راننده است',
  TRIP_ASSIGNED: 'به راننده پیشنهاد شد',
  TRIP_AUTO_ASSIGNED: 'به‌صورت خودکار به نزدیک‌ترین راننده پیشنهاد شد',
  TRIP_REASSIGNED: 'به راننده دیگری پیشنهاد شد',
  DELIVERY_ARRIVED: 'راننده به مقصد رسید؛ کد تحویل ارسال شد',
  DELIVERY_CODE_WRONG: 'کد تحویل اشتباه وارد شد',
  TRIP_OFFERED: 'برای رانندگان نزدیک ارسال شد',
  OFFERS_RESTARTED: 'ارسال به رانندگان از نو شروع شد',
  OFFER_EXPIRED: 'مهلت پاسخ راننده تمام شد',
  TRIP_REJECTED: 'راننده نپذیرفت',
  TRIP_ACCEPTED: 'راننده پذیرفت',
  TRIP_ARRIVED: 'راننده رسید',
  TRIP_STARTED: 'سفر شروع شد',
  TRIP_COMPLETED: 'سفر پایان یافت',
  TRIP_CANCELLED: 'سفر لغو شد',
};
export const eventLabel = (type: string) => EVENTS[type] ?? type;

export const driverIssueLabel: Record<string, string> = {
  batch_full: 'به سقف تعداد بسته‌های همزمان رسیده‌اید',
  batch_closed: 'همهٔ بسته‌ها بارگیری شده‌اند و در مسیر تحویل هستید؛ بستهٔ تازه نمی‌گیرید',
  out_of_order: 'نوبت این مرحله نیست؛ ابتدا توقف قبلیِ برنامهٔ مسیر را انجام دهید',
  driver_not_approved: 'درخواست رانندگی شما هنوز تأیید نشده است',
  no_active_vehicle: 'ابتدا در بخش «رانندگی» یک خودرو را فعال کنید',
  document_expired: 'گواهینامه یا مدارک خودرو منقضی شده است',
  outside_schedule: 'اکنون خارج از ساعت کاری برنامهٔ شما هستید',
  debt_limit_reached: 'بدهی کمیسیون شما به سقف رسیده است؛ ابتدا آن را تسویه کنید',
};

const R = 6_371_000;
const rad = (d: number) => (d * Math.PI) / 180;

/** Straight-line distance in metres between two [lng, lat] points. */
export function haversineMeters(a: LngLat, b: LngLat): number {
  const dLat = rad(b[1] - a[1]);
  const dLng = rad(b[0] - a[0]);
  const h = Math.sin(dLat / 2) ** 2 + Math.cos(rad(a[1])) * Math.cos(rad(b[1])) * Math.sin(dLng / 2) ** 2;
  return 2 * R * Math.asin(Math.sqrt(h));
}

/** No routing engine yet: road distance ~ 1.3 x straight line, city speed ~ 30 km/h. */
export function estimateRoute(a: LngLat, b: LngLat): { distanceMeters: number; durationMinutes: number } {
  const distanceMeters = Math.max(100, Math.round(haversineMeters(a, b) * 1.3));
  return { distanceMeters, durationMinutes: Math.max(1, Math.ceil(distanceMeters / 500)) };
}

export function secondsLeft(expiresAt: string | null | undefined, nowMs: number): number {
  if (!expiresAt) return 0;
  return Math.max(0, Math.floor((new Date(expiresAt).getTime() - nowMs) / 1000));
}

export function formatCountdown(sec: number): string {
  const m = Math.floor(sec / 60);
  const s = sec % 60;
  return toFaDigits(`${String(m).padStart(2, '0')}:${String(s).padStart(2, '0')}`);
}

export type DriverStep = 'arrive' | 'start' | 'complete';

/** The one button a driver sees once the trip is accepted. */
export function driverNextStep(s: TripStatus): DriverStep | null {
  if (s === 'ACCEPTED') return 'arrive';
  if (s === 'ARRIVED') return 'start';
  if (s === 'ON_TRIP') return 'complete';
  return null;
}
export const driverStepLabel: Record<DriverStep, string> = { arrive: 'رسیدم', start: 'شروع سفر', complete: 'پایان سفر' };

export const geoLink = (lat: number, lng: number) => `geo:${lat},${lng}`;

/** crypto.randomUUID only exists on secure origins (https or localhost); a phone on the LAN over http needs a fallback. */
export function newRequestId(): string {
  if (typeof crypto.randomUUID === 'function') return crypto.randomUUID();
  const b = crypto.getRandomValues(new Uint8Array(16));
  b[6] = (b[6] & 0x0f) | 0x40;
  b[8] = (b[8] & 0x3f) | 0x80;
  const h = Array.from(b, (x) => x.toString(16).padStart(2, '0')).join('');
  return `${h.slice(0, 8)}-${h.slice(8, 12)}-${h.slice(12, 16)}-${h.slice(16, 20)}-${h.slice(20)}`;
}

export function formatDistance(meters: number): string {
  return meters < 1000 ? `${faNumber(Math.round(meters / 10) * 10)} متر` : `${faNumber(Math.round(meters / 100) / 10)} کیلومتر`;
}

/** What to tell the passenger when the trip moves to `next` (null: nothing worth interrupting for). */
export function statusChangeMessage(prev: TripStatus | null, next: TripStatus): string | null {
  if (prev === null || prev === next) return null;
  switch (next) {
    case 'ACCEPTED':
      return 'راننده سفر را پذیرفت و در راه است';
    case 'ARRIVED':
      return 'راننده به مبدأ رسید';
    case 'COMPLETED':
      return 'سفر شما پایان یافت';
    case 'CANCELLED':
      return 'سفر لغو شد';
    default:
      return null;
  }
}

/** Booking limits, mirrored from the server (the server decides). */
export const BOOKING = { minLeadMinutes: 30, maxAheadDays: 7 } as const;

/** A Tehran wall-clock date (YYYY-MM-DD) and time (HH:MM) as an absolute ISO instant. Iran has no daylight saving (UTC+3:30). */
export const bookingIso = (dateIso: string, hhmm: string): string => (dateIso && /^\d{2}:\d{2}$/.test(hhmm) ? new Date(`${dateIso}T${hhmm}:00+03:30`).toISOString() : '');

/** A message when the chosen time cannot be booked, '' when it can. */
export function bookingProblem(iso: string, now: Date = new Date()): string {
  if (!iso) return 'تاریخ و ساعت رزرو را انتخاب کنید';
  const diff = new Date(iso).getTime() - now.getTime();
  if (!Number.isFinite(diff)) return 'زمان رزرو معتبر نیست';
  if (diff < BOOKING.minLeadMinutes * 60_000) return `رزرو باید دست‌کم ${toFaDigits(BOOKING.minLeadMinutes)} دقیقه جلوتر باشد`;
  if (diff > BOOKING.maxAheadDays * 24 * 60 * 60_000) return `رزرو را حداکثر برای ${toFaDigits(BOOKING.maxAheadDays)} روز آینده می‌توانید ثبت کنید`;
  return '';
}

/** The five-digit delivery code from what was typed (Persian digits and spaces allowed); null if it is not five digits. */
export function parseDeliveryCode(text: string): string | null {
  const t = toLatinDigits(text).replace(/\s/g, '');
  return /^\d{5}$/.test(t) ? t : null;
}

/** An Iranian mobile number typed any usual way: 09123456789, 9123456789, +989123456789, with Persian digits, spaces or dashes. */
export function isMobileNumber(text: string): boolean {
  return /^(?:\+98|0098|98|0)?9\d{9}$/.test(toLatinDigits(text).replace(/[\s\-()]/g, ''));
}

type DeliveryView = { tripType?: string; deliveryArrivedAt?: string | null; deliveredAt?: string | null; deliveryCode?: string | null; recipientName?: string | null };

/** What the sender is told about the delivery now; '' for a trip that is not a delivery. */
export function deliveryStateText(t: DeliveryView): string {
  if (t.tripType !== 'DELIVERY') return '';
  const who = t.recipientName ?? 'گیرنده';
  if (t.deliveredAt) return `تحویل با موفقیت انجام شد؛ بسته به ${who} رسید.`;
  if (t.deliveryArrivedAt && t.deliveryCode) {
    return `راننده به مقصد رسید. کد تحویل برای ${who} پیامک شد و روی صفحهٔ پیگیری او هم هست. اگر ${who} گوشی هوشمند ندارد، راننده با شما تماس می‌گیرد؛ کد زیر را به او بگویید.`;
  }
  if (t.deliveryArrivedAt) return `راننده به مقصد رسید و کد تحویل برای ${who} پیامک شد؛ ${who} کد را به راننده می‌گوید.`;
  return `بسته را به ${who} تحویل می‌دهیم؛ پیوند پیگیری را برایش بفرستید تا راننده را روی نقشه ببیند و هنگام رسیدن کد تحویل را بگیرد.`;
}

type StopView = { kind: string; title: string; recipientName: string | null };

/** One line of the driver's round: what to do and where. */
export function stopLabel(s: StopView): string {
  return s.kind === 'PICKUP' ? `بارگیری بسته از ${s.title}` : `تحویل بسته در ${s.title}${s.recipientName ? ` به ${s.recipientName}` : ''}`;
}
