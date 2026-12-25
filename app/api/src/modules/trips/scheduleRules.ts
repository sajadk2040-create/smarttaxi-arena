export type Slot = { weekday: number; startMinute: number; endMinute: number };

/** Iran has no daylight saving time since 2022: Tehran is always UTC+03:30. */
const TEHRAN_OFFSET_MS = 210 * 60_000;

/** A driver may stay online this long; after that the server sets them offline (when no trip is in progress). */
export const MAX_ONLINE_HOURS = 12;
export const MAX_SLOTS = 28;

/** Tehran local weekday (0 = Saturday ... 6 = Friday) and minute of the day. */
export function tehranWeekMinute(now: Date): { weekday: number; minute: number } {
  const t = new Date(now.getTime() + TEHRAN_OFFSET_MS);
  return { weekday: (t.getUTCDay() + 1) % 7, minute: t.getUTCHours() * 60 + t.getUTCMinutes() };
}

/** No slots means no restriction. */
export function isWithinSchedule(slots: Slot[], now: Date): boolean {
  if (slots.length === 0) return true;
  const { weekday, minute } = tehranWeekMinute(now);
  return slots.some((s) => s.weekday === weekday && minute >= s.startMinute && minute < s.endMinute);
}

/** 'overlap' when two slots of the same day cross each other, otherwise null. */
export function validateSlots(slots: Slot[]): 'overlap' | null {
  const sorted = [...slots].sort((a, b) => a.weekday - b.weekday || a.startMinute - b.startMinute);
  for (let i = 1; i < sorted.length; i++) {
    if (sorted[i].weekday === sorted[i - 1].weekday && sorted[i].startMinute < sorted[i - 1].endMinute) return 'overlap';
  }
  return null;
}

export function exceededOnline(onlineSince: Date | null, now: Date): boolean {
  return onlineSince !== null && now.getTime() - onlineSince.getTime() > MAX_ONLINE_HOURS * 3_600_000;
}
