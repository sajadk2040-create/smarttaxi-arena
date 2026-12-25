export type DriverStatus = 'PENDING' | 'APPROVED' | 'REJECTED' | 'SUSPENDED';
export type DriverAction = 'approve' | 'reject' | 'suspend';

const transitions: Record<DriverAction, { from: DriverStatus[]; to: DriverStatus }> = {
  approve: { from: ['PENDING', 'SUSPENDED'], to: 'APPROVED' },
  reject: { from: ['PENDING'], to: 'REJECTED' },
  suspend: { from: ['APPROVED'], to: 'SUSPENDED' },
};

/** The status after the action, or null when the action is not allowed from the current status. */
export function nextStatus(current: DriverStatus, action: DriverAction): DriverStatus | null {
  const t = transitions[action];
  return t.from.includes(current) ? t.to : null;
}

/** True for a real calendar date written as YYYY-MM-DD (Gregorian). */
export function isDateValid(iso: string): boolean {
  const m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(iso);
  if (!m) return false;
  const [y, mo, d] = [Number(m[1]), Number(m[2]), Number(m[3])];
  const dt = new Date(Date.UTC(y, mo - 1, d));
  return dt.getUTCFullYear() === y && dt.getUTCMonth() === mo - 1 && dt.getUTCDate() === d;
}

/** Today's date in Iran (Asia/Tehran) as YYYY-MM-DD. */
export function todayIso(now: Date = new Date()): string {
  return new Intl.DateTimeFormat('en-CA', { timeZone: 'Asia/Tehran' }).format(now);
}

/** A document is valid through its expiry date; it is expired from the next day. */
export function isExpired(expiresOn: string, today: string): boolean {
  return expiresOn < today;
}

/** Trim, collapse whitespace, upper-case. */
export function normalizePlate(raw: string): string {
  return raw.trim().replace(/\s+/g, ' ').toUpperCase();
}
