// A driver's debt is the unpaid commission of cash trips: a negative wallet balance (rials).
// At the region's ceiling the driver may finish the trip in progress but receives no new trip and cannot go online.
export type DebtLevel = 'NONE' | 'WARN' | 'BLOCKED';
export type DebtVerdict = { debt: number; limit: number | null; level: DebtLevel };

export const DEBT_ISSUE = 'debt_limit_reached';
/** The driver is warned from this share of the ceiling on. */
export const WARN_PERCENT = 80;

export const debtOf = (balance: number): number => (balance < 0 ? -balance : 0);

export function debtVerdict(balance: number, limit: number | null): DebtVerdict {
  const debt = debtOf(balance);
  if (limit === null || debt === 0) return { debt, limit, level: 'NONE' };
  if (debt >= limit) return { debt, limit, level: 'BLOCKED' };
  if (debt * 100 >= limit * WARN_PERCENT) return { debt, limit, level: 'WARN' };
  return { debt, limit, level: 'NONE' };
}

/** The error code that keeps a driver from taking new work, or null. */
export const debtIssueOf = (balance: number, limit: number | null): string | null => (debtVerdict(balance, limit).level === 'BLOCKED' ? DEBT_ISSUE : null);

/**
 * How much of a credit paid down the driver's debt: the part that lifted the balance out of the negative.
 * (The debt is the negative wallet balance, so earnings settle it by themselves; this only explains it.)
 */
export function settledAgainstDebt(amount: number, balanceAfter: number): number {
  if (amount <= 0) return 0;
  const before = balanceAfter - amount;
  return before >= 0 ? 0 : Math.min(amount, -before);
}

/** A driver in debt is reminded when the debt reaches these ages (Tehran calendar days). */
export const DEBT_REMIND_DAYS = [3, 7] as const;

const dayIndex = (d: Date): number => Math.floor((d.getTime() + 210 * 60_000) / 86_400_000); // Tehran is UTC+03:30, no daylight saving

/** How many Tehran calendar days the debt has lasted: 0 = it began today. */
export const debtDays = (since: Date, now: Date = new Date()): number => Math.max(0, dayIndex(now) - dayIndex(since));

/** Finance managers are told about drivers whose debt is at least this old (Tehran calendar days). */
export const DEBT_ESCALATE_DAYS = 7;
