import { describe, expect, it } from 'vitest';
import { daysFromSlots, emptyDays, minutesToTime, slotsFromDays, timeToMinutes } from '../src/scheduleUi';

describe('time conversion', () => {
  it('round trips normal times and shows midnight as 00:00', () => {
    expect(minutesToTime(8 * 60 + 5)).toBe('08:05');
    expect(minutesToTime(1440)).toBe('00:00');
    expect(timeToMinutes('08:05')).toBe(485);
    expect(timeToMinutes('24:00')).toBeNull();
    expect(timeToMinutes('12:60')).toBeNull();
    expect(timeToMinutes('abc')).toBeNull();
  });
});

describe('slotsFromDays', () => {
  it('builds slots and treats an end of 00:00 as midnight', () => {
    const days = emptyDays();
    days[0] = [{ start: '08:00', end: '12:00' }, { start: '14:00', end: '00:00' }];
    const r = slotsFromDays(days);
    expect(r.error).toBeNull();
    expect(r.slots).toEqual([
      { weekday: 0, startMinute: 480, endMinute: 720 },
      { weekday: 0, startMinute: 840, endMinute: 1440 },
    ]);
  });
  it('rejects an end before the start, and overlaps, naming the day', () => {
    const a = emptyDays();
    a[2] = [{ start: '10:00', end: '09:00' }];
    expect(slotsFromDays(a).error).toContain('دوشنبه');
    const b = emptyDays();
    b[1] = [{ start: '08:00', end: '12:00' }, { start: '11:00', end: '15:00' }];
    expect(slotsFromDays(b).error).toContain('هم‌پوشانی');
  });
  it('an empty week is valid and means no restriction', () => {
    expect(slotsFromDays(emptyDays())).toEqual({ slots: [], error: null });
  });
  it('daysFromSlots reverses it', () => {
    const slots = [{ weekday: 3, startMinute: 480, endMinute: 1440 }];
    expect(slotsFromDays(daysFromSlots(slots)).slots).toEqual(slots);
  });
});
