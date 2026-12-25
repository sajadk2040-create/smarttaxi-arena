import { describe, expect, it } from 'vitest';
import { validWaveSizes, waveTarget } from '../src/modules/trips/offerRules';

describe('validWaveSizes', () => {
  it('accepts 1 to 8 whole numbers from 1 to 50 that never shrink', () => {
    expect(validWaveSizes([3, 5, 8, 12])).toBe(true);
    expect(validWaveSizes([4])).toBe(true);
    expect(validWaveSizes([3, 3, 5])).toBe(true);
  });
  it('refuses the rest', () => {
    expect(validWaveSizes([])).toBe(false);
    expect(validWaveSizes([5, 3])).toBe(false);
    expect(validWaveSizes([0, 2])).toBe(false);
    expect(validWaveSizes([2, 51])).toBe(false);
    expect(validWaveSizes([1.5])).toBe(false);
    expect(validWaveSizes([1, 2, 3, 4, 5, 6, 7, 8, 9])).toBe(false);
    expect(validWaveSizes('3,5')).toBe(false);
    expect(validWaveSizes(null)).toBe(false);
  });
});

describe('waveTarget', () => {
  it('widens every wave and repeats the last size', () => {
    const sizes = [3, 5, 8];
    expect(waveTarget(0, 20, sizes)).toEqual({ wave: 0, size: 3 });
    expect(waveTarget(19.9, 20, sizes)).toEqual({ wave: 0, size: 3 });
    expect(waveTarget(20, 20, sizes)).toEqual({ wave: 1, size: 5 });
    expect(waveTarget(45, 20, sizes)).toEqual({ wave: 2, size: 8 });
    expect(waveTarget(500, 20, sizes)).toEqual({ wave: 25, size: 8 });
  });
  it('never goes before the first wave', () => {
    expect(waveTarget(-5, 20, [3])).toEqual({ wave: 0, size: 3 });
  });
});
