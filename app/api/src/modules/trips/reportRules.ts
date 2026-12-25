export const MAX_RANGE_DAYS = 93;
const DAY_MS = 86_400_000;

/** Today's date in Tehran (UTC+03:30, no daylight saving) as YYYY-MM-DD. */
export const tehranToday = (now: Date): string => new Date(now.getTime() + 210 * 60_000).toISOString().slice(0, 10);

// Date.parse gives NaN for impossible dates (month 13); toISOString() would throw a RangeError on them.
const isDate = (s: string): boolean => {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(s)) return false;
  const t = Date.parse(`${s}T00:00:00Z`);
  return !Number.isNaN(t) && new Date(t).toISOString().slice(0, 10) === s;
};
const addDays = (s: string, n: number): string => new Date(Date.parse(`${s}T00:00:00Z`) + n * DAY_MS).toISOString().slice(0, 10);

/** The report period (inclusive Tehran dates): the last 7 days by default, at most 93 days. Null when invalid. */
export function parseRange(from: string | undefined, to: string | undefined, now: Date): { from: string; to: string } | null {
  const end = to ?? tehranToday(now);
  const start = from ?? addDays(end, -6);
  if (!isDate(start) || !isDate(end) || start > end) return null;
  const days = (Date.parse(`${end}T00:00:00Z`) - Date.parse(`${start}T00:00:00Z`)) / DAY_MS + 1;
  return days > MAX_RANGE_DAYS ? null : { from: start, to: end };
}

/** Percentage with one decimal. */
export const completionRate = (completed: number, requested: number): number => (requested === 0 ? 0 : Math.round((completed / requested) * 1000) / 10);
