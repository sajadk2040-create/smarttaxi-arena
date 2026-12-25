import { describe, expect, it } from 'vitest';
import { boundsOf, coverState, pointInGeometry } from '../src/areas';

const square = { type: 'Polygon', coordinates: [[[52.5, 29.5], [52.7, 29.5], [52.7, 29.7], [52.5, 29.7], [52.5, 29.5]]] };
const donut = {
  type: 'Polygon',
  coordinates: [
    [[0, 0], [10, 0], [10, 10], [0, 10], [0, 0]],
    [[4, 4], [6, 4], [6, 6], [4, 6], [4, 4]],
  ],
};
const multi = { type: 'MultiPolygon', coordinates: [square.coordinates, donut.coordinates] };

describe('pointInGeometry', () => {
  it('inside and outside a polygon', () => {
    expect(pointInGeometry([52.6, 29.6], square)).toBe(true);
    expect(pointInGeometry([52.8, 29.6], square)).toBe(false);
    expect(pointInGeometry([52.6, 29.8], square)).toBe(false);
  });
  it('a hole is outside', () => {
    expect(pointInGeometry([2, 2], donut)).toBe(true);
    expect(pointInGeometry([5, 5], donut)).toBe(false);
  });
  it('any part of a multipolygon counts', () => {
    expect(pointInGeometry([52.6, 29.6], multi)).toBe(true);
    expect(pointInGeometry([2, 2], multi)).toBe(true);
    expect(pointInGeometry([50, 50], multi)).toBe(false);
  });
  it('other geometry types never contain a point', () => {
    expect(pointInGeometry([1, 1], { type: 'Point', coordinates: [1, 1] })).toBe(false);
  });
});

describe('boundsOf', () => {
  it('covers every geometry', () => {
    expect(boundsOf([square, donut])).toEqual([0, 0, 52.7, 29.7]);
    expect(boundsOf([])).toBeNull();
  });
});

describe('coverState', () => {
  it('is null until a point is chosen, then inside or outside', () => {
    expect(coverState(null, [{ geometry: square }])).toBeNull();
    expect(coverState([52.6, 29.6], [{ geometry: square }])).toBe('inside');
    expect(coverState([52.6, 29.6], [])).toBe('outside');
    expect(coverState([1, 1], [{ geometry: square }])).toBe('outside');
  });
});
