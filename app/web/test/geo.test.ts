import { describe, expect, it } from 'vitest';
import { checkPoints, fromGeometry, hasSelfIntersection, previewData, toPolygon, type LngLat } from '../src/geo';

const square: LngLat[] = [
  [52.5, 29.5],
  [52.6, 29.5],
  [52.6, 29.6],
  [52.5, 29.6],
];

describe('toPolygon', () => {
  it('needs at least 3 points', () => {
    expect(toPolygon([])).toBeNull();
    expect(toPolygon(square.slice(0, 2))).toBeNull();
  });
  it('closes the ring', () => {
    const g = toPolygon(square)!;
    expect(g.type).toBe('Polygon');
    expect(g.coordinates[0]).toHaveLength(5);
    expect(g.coordinates[0][4]).toEqual(g.coordinates[0][0]);
  });
});

describe('fromGeometry', () => {
  it('round-trips a polygon', () => {
    const r = fromGeometry(toPolygon(square)!)!;
    expect(r.points).toEqual(square);
    expect(r.extraParts).toBe(false);
  });
  it('flags extra polygons and holes', () => {
    const ring = [...square, square[0]];
    expect(fromGeometry({ type: 'MultiPolygon', coordinates: [[ring], [ring]] })!.extraParts).toBe(true);
    expect(fromGeometry({ type: 'Polygon', coordinates: [ring, ring] })!.extraParts).toBe(true);
    expect(fromGeometry({ type: 'MultiPolygon', coordinates: [[ring]] })!.extraParts).toBe(false);
  });
  it('rejects bad input', () => {
    expect(fromGeometry({ type: 'Point', coordinates: [1, 2] })).toBeNull();
    expect(fromGeometry({ type: 'Polygon', coordinates: [] })).toBeNull();
    expect(fromGeometry({ type: 'Polygon', coordinates: [[[1, 2], [3, 4]]] })).toBeNull();
  });
});

describe('checkPoints', () => {
  it('accepts a square', () => expect(checkPoints(square)).toBe('ok'));
  it('too few points', () => expect(checkPoints(square.slice(0, 2))).toBe('too_few'));
  it('collinear points are degenerate', () =>
    expect(checkPoints([[0, 0], [1, 1], [2, 2]])).toBe('degenerate'));
  it('bow-tie self-intersects', () => {
    const bow: LngLat[] = [[0, 0], [2, 2], [2, 0], [0, 2]];
    expect(hasSelfIntersection(bow)).toBe(true);
    expect(checkPoints(bow)).toBe('self_intersect');
  });
  it('concave polygon is fine', () => {
    const l: LngLat[] = [[0, 0], [4, 0], [4, 1], [1, 1], [1, 4], [0, 4]];
    expect(checkPoints(l)).toBe('ok');
  });
});

describe('previewData', () => {
  it('empty, line, polygon', () => {
    expect(previewData([]).features).toHaveLength(0);
    expect(previewData(square.slice(0, 1)).features).toHaveLength(0);
    expect(previewData(square.slice(0, 2)).features[0].geometry.type).toBe('LineString');
    expect(previewData(square).features[0].geometry.type).toBe('Polygon');
  });
});
