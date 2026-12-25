import { toFaDigits } from './jalali';

/** The number on the bell: nothing for 0, Persian digits, and "۹۹+" above 99. */
export function badgeText(unread: number): string {
  if (!Number.isFinite(unread) || unread <= 0) return '';
  return unread > 99 ? `${toFaDigits(99)}+` : toFaDigits(Math.floor(unread));
}

/** A Web Push key (base64url) as the bytes the browser's subscribe() wants. */
export function urlBase64ToUint8Array(b64: string) {
  const padded = (b64 + '='.repeat((4 - (b64.length % 4)) % 4)).replace(/-/g, '+').replace(/_/g, '/');
  const raw = atob(padded);
  const out = new Uint8Array(raw.length);
  for (let i = 0; i < raw.length; i++) out[i] = raw.charCodeAt(i);
  return out;
}

export type PushState = 'unsupported' | 'blocked' | 'off' | 'on';

/** The line under the inbox: what the push switch does or why it cannot be used; '' when push is not available at all. */
export function pushStateText(state: PushState): string {
  switch (state) {
    case 'off':
      return 'دریافت اعلان روی این دستگاه، حتی وقتی برنامه بسته است';
    case 'on':
      return 'اعلان این دستگاه فعال است (خاموش کردن)';
    case 'blocked':
      return 'اعلان در مرورگر مسدود است؛ از تنظیمات سایت آزادش کنید';
    default:
      return '';
  }
}

// Which screen (tab) a notification is about, most fitting first. Kinds not listed open nothing.
const KIND_TABS: Record<string, string[]> = {
  OFFER: ['drive'],
  OFFER_WITHDRAWN: ['drive'],
  OFFER_EXPIRED: ['drive'],
  TRIP_ACCEPTED: ['trip'],
  TRIP_ARRIVED: ['trip'],
  TRIP_COMPLETED: ['trip'],
  TRIP_AT_DESTINATION: ['trip'],
  TRIP_DELIVERED: ['trip'],
  TRIP_CANCELLED: ['trip', 'drive'], // goes to the passenger or to the driver of the trip; one who is both lands on "trip"
  MANAGER_ATTENTION: ['dispatch'],
  BATCH_PROPOSAL: ['dispatch'],
  DEBT_REMINDER: ['wallet'],
  DEBT_BLOCKED: ['wallet'],
  DEBT_DIGEST: ['finance'],
  EXPIRY_REMINDER: ['driver'],
  DRIVER_SUSPENDED: ['driver'],
};

/** The tab to open for a notification kind, among the tabs this user actually has; null when there is none. */
export function pickTab(kind: string, available: string[]): string | null {
  return (KIND_TABS[kind] ?? []).find((t) => available.includes(t)) ?? null;
}

/** What the test notification showed: how many of this person's devices the push service accepted it for. */
export function pushTestText(r: { devices: number; sent: number } | null): string {
  if (r === null) return 'ارسال انجام نشد؛ کمی بعد دوباره امتحان کنید';
  if (r.devices === 0) return 'این دستگاه هنوز برای اعلان ثبت نشده است';
  if (r.sent === 0) return 'سرویس اعلان مرورگر پاسخ نداد (اینترنت یا فیلترینگ)';
  if (r.sent < r.devices) return 'برای بعضی از دستگاه‌ها ارسال نشد';
  return 'ارسال شد؛ اگر اعلانی نیامد، اجازهٔ اعلان را در تنظیمات مرورگر ببینید';
}
