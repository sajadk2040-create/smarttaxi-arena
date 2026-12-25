import { describe, expect, it } from 'vitest';
import { HOLD_MS, holdProgress, holdSecondsLeft, offerFraction, parseWaveSizes, timeTone } from '../src/offerUi';

const at = (s: number) => new Date(Date.UTC(2026, 11, 6, 10, 0, s)).toISOString();
const ms = (s: number) => Date.UTC(2026, 11, 6, 10, 0, s);

describe('offerFraction', () => {
  it('goes from 1 to 0 over the length of the offer', () => {
    expect(offerFraction(at(120), at(0), ms(0))).toBe(1);
    expect(offerFraction(at(120), at(0), ms(60))).toBe(0.5);
    expect(offerFraction(at(120), at(0), ms(120))).toBe(0);
    expect(offerFraction(at(120), at(0), ms(500))).toBe(0);
  });
  it('uses the default length when the start is unknown, and 0 with no expiry', () => {
    expect(offerFraction(at(120), null, ms(60))).toBe(0.5);
    expect(offerFraction(null, at(0), ms(10))).toBe(0);
    expect(offerFraction('not a date', at(0), ms(10))).toBe(0);
  });
});

describe('timeTone', () => {
  it('is calm, then a warning, then urgent', () => {
    expect(timeTone(1)).toBe('ok');
    expect(timeTone(0.51)).toBe('ok');
    expect(timeTone(0.5)).toBe('warn');
    expect(timeTone(0.26)).toBe('warn');
    expect(timeTone(0.25)).toBe('late');
    expect(timeTone(0)).toBe('late');
  });
});

describe('holding the accept button', () => {
  it('takes three seconds', () => {
    expect(HOLD_MS).toBe(3000);
    expect(holdProgress(1000, 1000)).toBe(0);
    expect(holdProgress(1000, 2500)).toBe(0.5);
    expect(holdProgress(1000, 4000)).toBe(1);
    expect(holdProgress(1000, 9000)).toBe(1);
    expect(holdProgress(1000, 500)).toBe(0);
  });
  it('counts the seconds still to hold', () => {
    expect(holdSecondsLeft(0)).toBe(3);
    expect(holdSecondsLeft(0.4)).toBe(2);
    expect(holdSecondsLeft(0.7)).toBe(1);
    expect(holdSecondsLeft(1)).toBe(1);
  });
});

describe('parseWaveSizes', () => {
  it('reads Persian or Latin digits separated by commas or spaces', () => {
    expect(parseWaveSizes('۳، ۵، ۸، ۱۲')).toEqual([3, 5, 8, 12]);
    expect(parseWaveSizes('3,5,8')).toEqual([3, 5, 8]);
    expect(parseWaveSizes('4')).toEqual([4]);
    expect(parseWaveSizes('٣ ٥')).toEqual([3, 5]);
  });
  it('refuses what the server would refuse', () => {
    expect(parseWaveSizes('')).toBeNull();
    expect(parseWaveSizes('5, 3')).toBeNull();
    expect(parseWaveSizes('0, 2')).toBeNull();
    expect(parseWaveSizes('2, 51')).toBeNull();
    expect(parseWaveSizes('a, b')).toBeNull();
    expect(parseWaveSizes('1,2,3,4,5,6,7,8,9')).toBeNull();
    expect(parseWaveSizes('1.5')).toBeNull();
  });
});

