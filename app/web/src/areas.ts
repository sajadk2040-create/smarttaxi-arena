import type { AnyGeometry, LngLat } from './geo';

type Ring = number[][];

/** Ray casting: is the point inside the ring? */
function inRing(p: LngLat, ring: Ring): boolean {
  let inside = false;
  for (let i = 0, j = ring.length - 1; i < ring.length; j = i++) {
    const [xi, yi] = ring[i];
    const [xj, yj] = ring[j];
    if (yi > p[1] !== yj > p[1] && p[0] < ((xj - xi) * (p[1] - yi)) / (yj - yi) + xi) inside = !inside;
  }
  return inside;
}

function inPolygon(p: LngLat, rings: Ring[]): boolean {
  if (rings.length === 0 || !inRing(p, rings[0])) return false;
  return !rings.slice(1).some((hole) => inRing(p, hole));
}

export function pointInGeometry(p: LngLat, g: AnyGeometry): boolean {
  if (g.type === 'Polygon') return inPolygon(p, g.coordinates as Ring[]);
  if (g.type === 'MultiPolygon') return (g.coordinates as Ring[][]).some((poly) => inPolygon(p, poly));
  return false;
}

/** [minLng, minLat, maxLng, maxLat] of all the geometries, or null when there are none. */
export function boundsOf(geometries: AnyGeometry[]): [number, number, number, number] | null {
  let b: [number, number, number, number] | null = null;
  const walk = (c: unknown) => {
    if (!Array.isArray(c)) return;
    if (typeof c[0] === 'number') {
      const [x, y] = c as number[];
      b = b ? [Math.min(b[0], x), Math.min(b[1], y), Math.max(b[2], x), Math.max(b[3], y)] : [x, y, x, y];
    } else c.forEach(walk);
  };
  geometries.forEach((g) => walk(g.coordinates));
  return b;
}

export type CoverState = 'inside' | 'outside';

/** Whether a point lies in any of the service areas (null while no point is chosen). */
export function coverState(p: LngLat | null, areas: { geometry: AnyGeometry }[]): CoverState | null {
  if (!p) return null;
  return areas.some((a) => pointInGeometry(p, a.geometry)) ? 'inside' : 'outside';
}
