import { describe, expect, it } from 'vitest';
import { DOC_KINDS, docKindLabel, docStatusLabel, fitSize, starsText } from '../src/documentUi';

describe('fitSize', () => {
  it('shrinks the longer side to the limit and keeps the proportions', () => {
    expect(fitSize(4000, 3000, 1600)).toEqual({ width: 1600, height: 1200 });
    expect(fitSize(3000, 4000, 1600)).toEqual({ width: 1200, height: 1600 });
  });
  it('never enlarges', () => expect(fitSize(800, 600, 1600)).toEqual({ width: 800, height: 600 }));
  it('never returns zero', () => expect(fitSize(10000, 1, 1600)).toEqual({ width: 1600, height: 1 }));
});

describe('labels', () => {
  it('every kind and status has a Persian label', () => {
    expect(DOC_KINDS.every((k) => docKindLabel[k].length > 0)).toBe(true);
    expect(Object.values(docStatusLabel).every((l) => l.length > 0)).toBe(true);
  });
});

describe('starsText', () => {
  it('fills the stars', () => {
    expect(starsText(4)).toBe('★★★★☆');
    expect(starsText(5)).toBe('★★★★★');
    expect(starsText(0)).toBe('☆☆☆☆☆');
  });
});
