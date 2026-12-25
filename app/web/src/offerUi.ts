/** How long a driver must hold the accept button; a deliberate press, not a stray tap. */
export const HOLD_MS = 3000;
/** The length of an offer when the server did not say (it is OFFER_SECONDS there). */
export const OFFER_DEFAULT_SECONDS = 120;

/** The share of the offer's time that is left, 1 = just offered, 0 = expired. */
export function offerFraction(expiresAt: string | null | undefined, assignedAt: string | null | undefined, nowMs: number): number {
  if (!expiresAt) return 0;
  const end = Date.parse(expiresAt);
  if (Number.isNaN(end)) return 0;
  const start = assignedAt ? Date.parse(assignedAt) : Number.NaN;
  const total = Number.isFinite(start) && end > start ? end - start : OFFER_DEFAULT_SECONDS * 1000;
  return Math.min(1, Math.max(0, (end - nowMs) / total));
}

export type TimeTone = 'ok' | 'warn' | 'late';

/** The colour of the time bar: calm while more than half is left, a warning under half, urgent under a quarter. */
export const timeTone = (fraction: number): TimeTone => (fraction > 0.5 ? 'ok' : fraction > 0.25 ? 'warn' : 'late');

/** How much of the hold is done, 0 to 1. */
export const holdProgress = (startMs: number, nowMs: number, holdMs = HOLD_MS): number => Math.min(1, Math.max(0, (nowMs - startMs) / holdMs));

/** Whole seconds still to hold, never below 1 while a hold is going on. */
export const holdSecondsLeft = (progress: number, holdMs = HOLD_MS): number => Math.max(1, Math.ceil(((1 - progress) * holdMs) / 1000));

const FA_DIGITS = '۰۱۲۳۴۵۶۷۸۹';
const AR_DIGITS = '٠١٢٣٤٥٦٧٨٩';

/** "۳، ۵، ۸، ۱۲" or "3,5,8" as the list of wave sizes; null unless it is 1 to 8 whole numbers from 1 to 50 that never shrink. */
export function parseWaveSizes(text: string): number[] | null {
  const latin = text.replace(/[۰-۹٠-٩]/g, (d) => String(FA_DIGITS.includes(d) ? FA_DIGITS.indexOf(d) : AR_DIGITS.indexOf(d)));
  const parts = latin.split(/[\s,،;؛]+/).filter(Boolean);
  if (parts.length < 1 || parts.length > 8 || !parts.every((p) => /^\d+$/.test(p))) return null;
  const sizes = parts.map(Number);
  return sizes.every((n, i) => n >= 1 && n <= 50 && (i === 0 || n >= sizes[i - 1])) ? sizes : null;
}
