// How far is it, really? A distance the client sends is a claim, not a fact.
// With ROUTER_URL set (an OSRM-shaped router) the server measures the street route and prices THAT.
// With no router (the default) nothing changes: the client's number is used, as before.
// If the router is set but unreachable, the claim is kept only when it is physically plausible;
// otherwise a straight line x 1.35 is used and the trip says it is an estimate.
export type RouteSource = 'ROUTER' | 'CLIENT' | 'STRAIGHT_LINE';
export type RoutePoint = { lat: number; lng: number };
export type RoutePlan = {
  distanceMeters: number;
  durationMinutes: number;
  source: RouteSource;
  exact: boolean;
  note: string | null;
  claimedMeters: number;
};
export type RouterConfig = { url: string | null; timeoutMs: number };

export const ROAD_FACTOR = 1.35; // a dense grid: you rarely travel diagonally (fallback only)
export const CITY_METERS_PER_MINUTE = 500; // 30 km/h (fallback only)

/** Read per call (not cached) so a deployment or a test can change it. Empty ROUTER_URL = routing off. */
export function routerConfig(env: Record<string, string | undefined> = process.env): RouterConfig {
  const raw = (env.ROUTER_URL ?? '').trim();
  const t = Number(env.ROUTER_TIMEOUT_MS);
  return { url: raw === '' ? null : raw.replace(/\/+$/, ''), timeoutMs: Number.isFinite(t) && t >= 200 && t <= 20000 ? t : 3000 };
}

export function haversineMeters(a: RoutePoint, b: RoutePoint): number {
  const r = 6371000;
  const rad = (d: number) => (d * Math.PI) / 180;
  const dLat = rad(b.lat - a.lat);
  const dLng = rad(b.lng - a.lng);
  const h = Math.sin(dLat / 2) ** 2 + Math.cos(rad(a.lat)) * Math.cos(rad(b.lat)) * Math.sin(dLng / 2) ** 2;
  return 2 * r * Math.asin(Math.min(1, Math.sqrt(h)));
}

/** The OSRM answer's distance and duration, or null when it is not a usable route. */
export function parseOsrm(body: unknown): { distanceMeters: number; durationSeconds: number } | null {
  if (typeof body !== 'object' || body === null) return null;
  const b = body as { code?: unknown; routes?: unknown };
  if (b.code !== 'Ok' || !Array.isArray(b.routes) || b.routes.length === 0) return null;
  const r = b.routes[0] as { distance?: unknown; duration?: unknown };
  if (typeof r.distance !== 'number' || typeof r.duration !== 'number') return null;
  if (!Number.isFinite(r.distance) || !Number.isFinite(r.duration) || r.distance <= 0 || r.duration < 0) return null;
  return { distanceMeters: Math.round(r.distance), durationSeconds: Math.round(r.duration) };
}

/** A sentence when the client's distance and the measured one disagree a lot; null when they agree. */
export function sanityNote(claimedMeters: number, realMeters: number, tolerancePct = 25): string | null {
  if (claimedMeters <= 0 || realMeters <= 0) return null;
  const low = (realMeters * (100 - tolerancePct)) / 100;
  const high = (realMeters * (100 + tolerancePct)) / 100;
  if (claimedMeters >= low && claimedMeters <= high) return null;
  return claimedMeters < low
    ? `مسافتِ ارسالی از برنامه (${Math.round(claimedMeters)} متر) خیلی کمتر از مسیر سنجیده‌شده (${realMeters} متر) بود؛ مسیر سنجیده‌شده محاسبه شد`
    : `مسافتِ ارسالی از برنامه (${Math.round(claimedMeters)} متر) خیلی بیشتر از مسیر سنجیده‌شده (${realMeters} متر) بود؛ مسیر سنجیده‌شده محاسبه شد`;
}

/** A road cannot be shorter than the crow flies, and a 4x detour (+2 km) is already absurd for a city taxi. */
export function plausibleClaim(claimedMeters: number, straightMeters: number): boolean {
  return claimedMeters >= straightMeters * 0.95 && claimedMeters <= straightMeters * 4 + 2000;
}

type Fetcher = (url: string, init?: { signal?: AbortSignal; headers?: Record<string, string> }) => Promise<{ ok: boolean; json: () => Promise<unknown> }>;

/** Ask the router. Never throws: any failure is null, because the caller has a fallback. */
export async function fetchRoute(
  cfg: RouterConfig,
  a: RoutePoint,
  b: RoutePoint,
  fetchImpl: Fetcher = fetch as unknown as Fetcher,
): Promise<{ distanceMeters: number; durationSeconds: number } | null> {
  if (!cfg.url) return null;
  const coords = `${a.lng.toFixed(6)},${a.lat.toFixed(6)};${b.lng.toFixed(6)},${b.lat.toFixed(6)}`;
  try {
    const res = await fetchImpl(`${cfg.url}/route/v1/driving/${coords}?overview=false&alternatives=false&steps=false`, {
      signal: AbortSignal.timeout(cfg.timeoutMs),
      headers: { Accept: 'application/json', 'User-Agent': 'SmartTaxi/1.0' },
    });
    if (!res.ok) return null;
    return parseOsrm(await res.json());
  } catch {
    return null;
  }
}

export async function resolveRoute(
  input: { origin: RoutePoint; destination: RoutePoint; claimedMeters: number; claimedMinutes: number },
  cfg: RouterConfig,
  fetchImpl?: Fetcher,
): Promise<RoutePlan> {
  const claimed = Math.round(input.claimedMeters);
  const asClaimed: RoutePlan = { distanceMeters: claimed, durationMinutes: Math.round(input.claimedMinutes), source: 'CLIENT', exact: false, note: null, claimedMeters: claimed };
  if (!cfg.url) return asClaimed; // routing off: exactly the old behaviour

  const route = await fetchRoute(cfg, input.origin, input.destination, fetchImpl);
  if (route) {
    return {
      distanceMeters: route.distanceMeters,
      durationMinutes: Math.max(1, Math.ceil(route.durationSeconds / 60)),
      source: 'ROUTER',
      exact: true,
      note: sanityNote(claimed, route.distanceMeters),
      claimedMeters: claimed,
    };
  }

  const straight = haversineMeters(input.origin, input.destination);
  if (plausibleClaim(claimed, straight)) return asClaimed;
  const distance = Math.round(straight * ROAD_FACTOR);
  return {
    distanceMeters: distance,
    durationMinutes: Math.max(1, Math.round(distance / CITY_METERS_PER_MINUTE)),
    source: 'STRAIGHT_LINE',
    exact: false,
    note: 'مسیریاب در دسترس نبود و مسافتِ ارسالی از برنامه معقول نبود؛ مسافت تخمینی (خط مستقیم × ۱٫۳۵) محاسبه شد',
    claimedMeters: claimed,
  };
}

// ---------- the route itself (for the driver's map) ----------
export type RouteLeg = {
  distanceMeters: number;
  durationMinutes: number;
  source: 'ROUTER' | 'STRAIGHT_LINE';
  /** [lng, lat] pairs, in driving order. */
  coordinates: [number, number][];
};

const isPair = (c: unknown): c is [number, number] =>
  Array.isArray(c) && c.length >= 2 && typeof c[0] === 'number' && typeof c[1] === 'number' && Number.isFinite(c[0]) && Number.isFinite(c[1]);

/** The SHORTEST (by distance) of the routes an OSRM answer holds, with its line; null when none is usable. */
export function parseOsrmGeometry(body: unknown): { distanceMeters: number; durationSeconds: number; coordinates: [number, number][] } | null {
  if (typeof body !== 'object' || body === null) return null;
  const b = body as { code?: unknown; routes?: unknown };
  if (b.code !== 'Ok' || !Array.isArray(b.routes)) return null;
  let best: { distanceMeters: number; durationSeconds: number; coordinates: [number, number][] } | null = null;
  for (const raw of b.routes) {
    const r = raw as { distance?: unknown; duration?: unknown; geometry?: { type?: unknown; coordinates?: unknown } };
    if (typeof r?.distance !== 'number' || typeof r.duration !== 'number' || !(r.distance > 0) || !(r.duration >= 0)) continue;
    const line = r.geometry?.coordinates;
    if (r.geometry?.type !== 'LineString' || !Array.isArray(line) || line.length < 2 || !line.every(isPair)) continue;
    if (best === null || r.distance < best.distanceMeters) {
      best = { distanceMeters: Math.round(r.distance), durationSeconds: Math.round(r.duration), coordinates: (line as [number, number][]).map((c) => [c[0], c[1]] as [number, number]) };
    }
  }
  return best;
}

/** At most `max` points, always keeping the first and the last (a long road would otherwise be a heavy answer). */
export function thinCoordinates(coords: [number, number][], max = 1200): [number, number][] {
  if (coords.length <= max || max < 3) return coords;
  const out: [number, number][] = [];
  const step = (coords.length - 1) / (max - 1);
  for (let i = 0; i < max - 1; i++) out.push(coords[Math.round(i * step)]);
  out.push(coords[coords.length - 1]);
  return out;
}

/**
 * The road from a to b with its line, the shortest of up to 3 alternatives. Never throws: without a router, or when it
 * does not answer, a straight line is returned (and says so), as with the price.
 */
export async function fetchLeg(cfg: RouterConfig, a: RoutePoint, b: RoutePoint, fetchImpl: Fetcher = fetch as unknown as Fetcher): Promise<RouteLeg> {
  if (cfg.url) {
    const coords = `${a.lng.toFixed(6)},${a.lat.toFixed(6)};${b.lng.toFixed(6)},${b.lat.toFixed(6)}`;
    try {
      const res = await fetchImpl(`${cfg.url}/route/v1/driving/${coords}?overview=full&geometries=geojson&alternatives=3&steps=false`, {
        signal: AbortSignal.timeout(cfg.timeoutMs),
        headers: { Accept: 'application/json', 'User-Agent': 'SmartTaxi/1.0' },
      });
      if (res.ok) {
        const r = parseOsrmGeometry(await res.json());
        if (r) return { distanceMeters: r.distanceMeters, durationMinutes: Math.max(1, Math.ceil(r.durationSeconds / 60)), source: 'ROUTER', coordinates: thinCoordinates(r.coordinates) };
      }
    } catch {
      /* fall through to the straight line */
    }
  }
  const distance = Math.round(haversineMeters(a, b) * ROAD_FACTOR);
  return {
    distanceMeters: distance,
    durationMinutes: Math.max(1, Math.round(distance / CITY_METERS_PER_MINUTE)),
    source: 'STRAIGHT_LINE',
    coordinates: [[a.lng, a.lat], [b.lng, b.lat]],
  };
}
