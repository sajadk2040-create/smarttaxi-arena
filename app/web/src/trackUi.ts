import type { PublicTrack } from './api';
import { faNumber } from './pricingUi';

/** The secret in the address of the recipient's page (/t/<token>), or null for any other address. */
export const trackToken = (pathname: string): string | null => /^\/t\/([A-Za-z0-9_-]{20,24})\/?$/.exec(pathname)?.[1] ?? null;

export const trackLink = (origin: string, token: string): string => `${origin.replace(/\/+$/, '')}/t/${token}`;

/** A link made from localhost or a private network address opens only on this machine or network. */
export function isLocalOrigin(origin: string): boolean {
  try {
    const h = new URL(origin).hostname;
    return h === 'localhost' || h === '127.0.0.1' || h === '::1' || /^10\./.test(h) || /^192\.168\./.test(h) || /^172\.(1[6-9]|2\d|3[01])\./.test(h) || h.endsWith('.local');
  } catch {
    return true;
  }
}

export const shareMessage = (url: string): string => `بسته‌ای برای شما در راه است. با این پیوند راننده را روی نقشه ببینید و هنگام رسیدن، کد تحویل را بگیرید: ${url}`;

type HeadlineView = Pick<PublicTrack, 'status' | 'cancelled' | 'deliveredAt' | 'deliveryCode'>;

/** The one line at the top of the recipient's page. */
export function trackHeadline(v: HeadlineView): string {
  if (v.cancelled) return 'این ارسال لغو شد';
  if (v.deliveredAt) return 'بسته تحویل داده شد';
  if (v.deliveryCode) return 'راننده به شما رسیده است';
  switch (v.status) {
    case 'ON_TRIP':
      return 'بستهٔ شما در راه است';
    case 'ARRIVED':
      return 'راننده به فرستنده رسیده و بسته را می‌گیرد';
    case 'ACCEPTED':
      return 'راننده برای گرفتن بسته از فرستنده می‌رود';
    default:
      return 'در انتظار پذیرفته‌شدن توسط راننده';
  }
}

export const etaText = (minutes: number | null, approximate: boolean | null): string =>
  minutes === null ? '' : `حدود ${faNumber(minutes)} دقیقه تا رسیدن${approximate ? ' (تقریبی)' : ''}`;

export function vehicleText(v: { brand: string | null; model: string | null; color: string | null; plate: string | null }): string {
  const car = [v.brand, v.model, v.color].filter(Boolean).join(' ');
  return [car, v.plate ? `پلاک ${v.plate}` : ''].filter(Boolean).join(' — ');
}
