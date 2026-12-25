export type LngLat = [number, number];
export type PolygonGeometry = { type: 'Polygon'; coordinates: LngLat[][] };
export type AnyGeometry = { type: string; coordinates: unknown };
export type PointsCheck = 'ok' | 'too_few' | 'degenerate' | 'self_intersect';

const isPoint = (p: unknown): p is LngLat =>
  Array.isArray(p) && p.length >= 2 && Number.isFinite(p[0]) && Number.isFinite(p[1]);

/** Closed GeoJSON polygon from editor points (the first point is repeated at the end). */
export function toPolygon(points: LngLat[]): PolygonGeometry | null {
  if (points.length < 3) return null;
  return { type: 'Polygon', coordinates: [[...points, points[0]]] };
}

/**
 * Editor points from a stored geometry: the outer ring of the first polygon.
 * extraParts = true when something would be lost (more polygons or holes).
 */
export function fromGeometry(g: AnyGeometry): { points: LngLat[]; extraParts: boolean } | null {
  let rings: unknown;
  let extraParts = false;
  if (g.type === 'Polygon' && Array.isArray(g.coordinates)) {
    rings = g.coordinates;
  } else if (g.type === 'MultiPolygon' && Array.isArray(g.coordinates) && g.coordinates.length > 0) {
    rings = g.coordinates[0];
    extraParts = g.coordinates.length > 1;
  } else {
    return null;
  }
  if (!Array.isArray(rings) || rings.length === 0 || !Array.isArray(rings[0])) return null;
  if (rings.length > 1) extraParts = true;
  const ring = (rings[0] as unknown[]).filter(isPoint).map((p) => [p[0], p[1]] as LngLat);
  if (ring.length > 1 && ring[0][0] === ring[ring.length - 1][0] && ring[0][1] === ring[ring.length - 1][1]) {
    ring.pop();
  }
  return ring.length >= 3 ? { points: ring, extraParts } : null;
}

const orient = (a: LngLat, b: LngLat, c: LngLat) => (b[0] - a[0]) * (c[1] - a[1]) - (b[1] - a[1]) * (c[0] - a[0]);
const within = (a: LngLat, b: LngLat, p: LngLat) =>
  Math.min(a[0], b[0]) <= p[0] && p[0] <= Math.max(a[0], b[0]) && Math.min(a[1], b[1]) <= p[1] && p[1] <= Math.max(a[1], b[1]);

function segmentsIntersect(p1: LngLat, p2: LngLat, p3: LngLat, p4: LngLat): boolean {
  const d1 = orient(p3, p4, p1);
  const d2 = orient(p3, p4, p2);
  const d3 = orient(p1, p2, p3);
  const d4 = orient(p1, p2, p4);
  if (((d1 > 0 && d2 < 0) || (d1 < 0 && d2 > 0)) && ((d3 > 0 && d4 < 0) || (d3 < 0 && d4 > 0))) return true;
  return (
    (d1 === 0 && within(p3, p4, p1)) ||
    (d2 === 0 && within(p3, p4, p2)) ||
    (d3 === 0 && within(p1, p2, p3)) ||
    (d4 === 0 && within(p1, p2, p4))
  );
}

/** True when two non-adjacent edges of the closed ring cross or touch. */
export function hasSelfIntersection(points: LngLat[]): boolean {
  const n = points.length;
  if (n < 4) return false;
  for (let i = 0; i < n; i++) {
    const a = points[i];
    const b = points[(i + 1) % n];
    for (let j = i + 1; j < n; j++) {
      if (j === i + 1 || (i === 0 && j === n - 1)) continue;
      if (segmentsIntersect(a, b, points[j], points[(j + 1) % n])) return true;
    }
  }
  return false;
}

export function signedArea(points: LngLat[]): number {
  let s = 0;
  for (let i = 0; i < points.length; i++) {
    const a = points[i];
    const b = points[(i + 1) % points.length];
    s += a[0] * b[1] - b[0] * a[1];
  }
  return s / 2;
}

/** Client-side pre-check; the server (PostGIS) stays the authority. */
export function checkPoints(points: LngLat[]): PointsCheck {
  if (points.length < 3) return 'too_few';
  if (hasSelfIntersection(points)) return 'self_intersect';
  if (Math.abs(signedArea(points)) < 1e-12) return 'degenerate';
  return 'ok';
}

export const checkMessages: Record<Exclude<PointsCheck, 'ok'>, string> = {
  too_few: 'حداقل سه نقطه لازم است',
  degenerate: 'نقطه‌ها روی یک خط هستند',
  self_intersect: 'ضلع‌ها یکدیگر را قطع می‌کنند',
};

/** Live preview for the map: polygon (3+ points), line (2) or nothing. */
export function previewData(points: LngLat[]) {
  const features: { type: 'Feature'; properties: object; geometry: { type: string; coordinates: unknown } }[] = [];
  if (points.length >= 3) {
    features.push({ type: 'Feature', properties: {}, geometry: { type: 'Polygon', coordinates: [[...points, points[0]]] } });
  } else if (points.length === 2) {
    features.push({ type: 'Feature', properties: {}, geometry: { type: 'LineString', coordinates: points } });
  }
  return { type: 'FeatureCollection' as const, features };
}
