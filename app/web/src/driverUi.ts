import type { DriverAction, DriverStatus, Vehicle } from './api';

export const statusLabel: Record<DriverStatus, string> = {
  PENDING: 'در انتظار تأیید',
  APPROVED: 'تأییدشده',
  REJECTED: 'ردشده',
  SUSPENDED: 'تعلیق‌شده',
};

export const actionLabel: Record<DriverAction, string> = { approve: 'تأیید', reject: 'رد', suspend: 'تعلیق' };

/** Mirrors the server's transition table: which actions a reviewer is offered. */
export function reviewActions(status: DriverStatus): DriverAction[] {
  switch (status) {
    case 'PENDING':
      return ['approve', 'reject'];
    case 'APPROVED':
      return ['suspend'];
    case 'SUSPENDED':
      return ['approve'];
    default:
      return [];
  }
}

/** Today's date in Iran as YYYY-MM-DD. */
export function todayIso(now: Date = new Date()): string {
  return new Intl.DateTimeFormat('en-CA', { timeZone: 'Asia/Tehran' }).format(now);
}

export type ExpiryState = 'expired' | 'soon' | 'ok';

const dayNumber = (iso: string) => Math.floor(Date.UTC(+iso.slice(0, 4), +iso.slice(5, 7) - 1, +iso.slice(8, 10)) / 86_400_000);

/** A document is valid through its expiry day; "soon" means within `soonDays` days. */
export function expiryState(expiresOn: string, today: string, soonDays = 30): ExpiryState {
  if (expiresOn < today) return 'expired';
  return dayNumber(expiresOn) - dayNumber(today) <= soonDays ? 'soon' : 'ok';
}

export const expiryLabel: Record<ExpiryState, string> = { expired: 'منقضی', soon: 'نزدیک انقضا', ok: 'معتبر' };

export function canActivateVehicle(driverStatus: DriverStatus, v: Vehicle, today: string): boolean {
  return (
    driverStatus === 'APPROVED' &&
    v.status === 'ACTIVE' &&
    !v.isActive &&
    expiryState(v.cardExpiresOn, today) !== 'expired' &&
    expiryState(v.insuranceExpiresOn, today) !== 'expired'
  );
}
