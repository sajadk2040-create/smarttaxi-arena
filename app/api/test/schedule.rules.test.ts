import { describe, expect, it } from 'vitest';
import { exceededOnline, isWithinSchedule, tehranWeekMinute, validateSlots } from '../src/modules/trips/scheduleRules';

describe('tehranWeekMinute', () => {
  it('Saturday is day 0 and Tehran is UTC+3:30', () => {
    // 2026-11-28 is a Saturday
    expect(tehranWeekMinute(new Date('2026-11-28T08:00:00Z'))).toEqual({ weekday: 0, minute: 11 * 60 + 30 });
  });
  it('crosses midnight into the next day', () => {
    expect(tehranWeekMinute(new Date('2026-11-28T20:45:00Z'))).toEqual({ weekday: 1, minute: 15 });
  });
  it('Friday is day 6', () => {
    expect(tehranWeekMinute(new Date('2026-11-27T10:00:00Z')).weekday).toBe(6);
  });
});

describe('isWithinSchedule', () => {
  const sat = new Date('2026-11-28T08:00:00Z'); // Saturday 11:30 Tehran
  it('no slots means no restriction', () => expect(isWithinSchedule([], sat)).toBe(true));
  it('inside, at the start, and outside (end is exclusive)', () => {
    expect(isWithinSchedule([{ weekday: 0, startMinute: 8 * 60, endMinute: 12 * 60 }], sat)).toBe(true);
    expect(isWithinSchedule([{ weekday: 0, startMinute: 11 * 60 + 30, endMinute: 13 * 60 }], sat)).toBe(true);
    expect(isWithinSchedule([{ weekday: 0, startMinute: 8 * 60, endMinute: 11 * 60 + 30 }], sat)).toBe(false);
  });
  it('another weekday does not count', () => {
    expect(isWithinSchedule([{ weekday: 1, startMinute: 0, endMinute: 1440 }], sat)).toBe(false);
  });
});

describe('validateSlots', () => {
  it('rejects overlaps on the same day only', () => {
    expect(validateSlots([{ weekday: 0, startMinute: 480, endMinute: 720 }, { weekday: 0, startMinute: 700, endMinute: 900 }])).toBe('overlap');
    expect(validateSlots([{ weekday: 0, startMinute: 480, endMinute: 720 }, { weekday: 0, startMinute: 720, endMinute: 900 }])).toBeNull();
    expect(validateSlots([{ weekday: 0, startMinute: 480, endMinute: 720 }, { weekday: 1, startMinute: 500, endMinute: 600 }])).toBeNull();
  });
});

describe('exceededOnline', () => {
  const now = new Date('2026-11-28T12:00:00Z');
  it('more than 12 hours is too long', () => {
    expect(exceededOnline(new Date('2026-11-27T23:00:00Z'), now)).toBe(true);
    expect(exceededOnline(new Date('2026-11-28T01:00:00Z'), now)).toBe(false);
    expect(exceededOnline(null, now)).toBe(false);
  });
});
