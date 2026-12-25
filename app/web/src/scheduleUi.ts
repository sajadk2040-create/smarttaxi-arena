import type { ScheduleSlot } from './api';

/** Iranian week: Saturday is day 0. */
export const WEEKDAYS = ['شنبه', 'یکشنبه', 'دوشنبه', 'سه‌شنبه', 'چهارشنبه', 'پنجشنبه', 'جمعه'];

export type DayRow = { start: string; end: string };
export type Days = DayRow[][];

export const emptyDays = (): Days => WEEKDAYS.map(() => []);

/** 1440 (end of day) is shown as 00:00, which is what a time input can express. */
export function minutesToTime(m: number): string {
  if (m >= 1440) return '00:00';
  return `${String(Math.floor(m / 60)).padStart(2, '0')}:${String(m % 60).padStart(2, '0')}`;
}

export function timeToMinutes(t: string): number | null {
  const m = /^(\d{1,2}):(\d{2})$/.exec(t.trim());
  if (!m) return null;
  const h = Number(m[1]);
  const min = Number(m[2]);
  return h > 23 || min > 59 ? null : h * 60 + min;
}

export const daysFromSlots = (slots: ScheduleSlot[]): Days => {
  const days = emptyDays();
  for (const s of slots) days[s.weekday].push({ start: minutesToTime(s.startMinute), end: minutesToTime(s.endMinute) });
  return days;
};

/** Turns the editor rows into slots; an end time of 00:00 means midnight (end of the day). */
export function slotsFromDays(days: Days): { slots: ScheduleSlot[]; error: string | null } {
  const slots: ScheduleSlot[] = [];
  for (let weekday = 0; weekday < days.length; weekday++) {
    const rows: ScheduleSlot[] = [];
    for (const row of days[weekday]) {
      const start = timeToMinutes(row.start);
      let end = timeToMinutes(row.end);
      if (end === 0) end = 1440;
      if (start === null || end === null || end <= start) return { slots: [], error: `${WEEKDAYS[weekday]}: ساعت پایان باید بعد از ساعت شروع باشد` };
      rows.push({ weekday, startMinute: start, endMinute: end });
    }
    rows.sort((a, b) => a.startMinute - b.startMinute);
    for (let i = 1; i < rows.length; i++) {
      if (rows[i].startMinute < rows[i - 1].endMinute) return { slots: [], error: `${WEEKDAYS[weekday]}: بازه‌ها هم‌پوشانی دارند` };
    }
    slots.push(...rows);
  }
  return { slots, error: null };
}
