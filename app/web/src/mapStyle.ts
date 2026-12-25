import type { StyleSpecification } from 'maplibre-gl';

export const TILES_PATH = '/tiles/shiraz.pmtiles';

/** A PMTiles archive starts with the 7 ASCII bytes "PMTiles". */
export function isPmtilesHeader(bytes: Uint8Array): boolean {
  const magic = 'PMTiles';
  if (bytes.length < magic.length) return false;
  for (let i = 0; i < magic.length; i++) if (bytes[i] !== magic.charCodeAt(i)) return false;
  return true;
}

/** True only when a real archive is served at TILES_PATH (a missing file must 404, not return index.html). */
export async function probeTiles(): Promise<boolean> {
  try {
    const res = await fetch(TILES_PATH, { headers: { Range: 'bytes=0-6' } });
    if (!res.ok) return false;
    return isPmtilesHeader(new Uint8Array(await res.arrayBuffer()).subarray(0, 7));
  } catch {
    return false;
  }
}

// A quiet, neutral basemap (greys and soft greens) drawn from the app's own paper and ink colours, so that the roads of a trip
// (amber, teal, grey) are the only strong colours on the map. No road is yellow or orange.
const PAL = {
  bg: '#f1f3ee',
  green: '#dfe8d8',
  water: '#c7dde8',
  building: '#e6e7e1',
  minor: '#ffffff', minorCase: '#e1e3dd',
  medium: '#ffffff', mediumCase: '#d5d8d1',
  major: '#fbfbf8', majorCase: '#c6cac2',
  highway: '#eeece3', highwayCase: '#b4b8ae',
  text: '#1b2428', textMuted: '#5b6770', halo: '#ffffff',
};
const SRC = 'protomaps';
const parks = ['park', 'forest', 'cemetery', 'golf_course', 'nature_reserve', 'grass', 'garden', 'pitch'];

type Layer = StyleSpecification['layers'][number];
type Stops = [number, number][]; // [zoom, width in px]

const widths = (stops: Stops, extra = 0) => ['interpolate', ['linear'], ['zoom'], ...stops.flatMap(([z, w]) => [z, w + extra])] as unknown as never;

/** A road class drawn as an outline and a fill, so that crossings stay clean. */
const road = (id: string, kinds: string[], casing: string, fill: string, stops: Stops, minzoom = 0): Layer[] => {
  const common = {
    type: 'line' as const,
    source: SRC,
    'source-layer': 'roads',
    minzoom,
    filter: ['in', ['get', 'kind'], ['literal', kinds]] as unknown as never,
    layout: { 'line-cap': 'round' as const, 'line-join': 'round' as const },
  };
  return [
    { ...common, id: `${id}-case`, paint: { 'line-color': casing, 'line-width': widths(stops, 1.6) } },
    { ...common, id, paint: { 'line-color': fill, 'line-width': widths(stops) } },
  ] as unknown as Layer[];
};

const labelPaint = (color: string) => ({ 'text-color': color, 'text-halo-color': PAL.halo, 'text-halo-width': 1.6 });

const sym = (o: Record<string, unknown>) => ({ type: 'symbol', source: SRC, ...o }) as unknown as Layer;

/** Names of places, streets and points of interest, in the Persian of the tiles. Only with the glyph files and the shaping plugin installed. */
function labels(font: string): Layer[] {
  const text = (size: number | unknown[]) => ({ 'text-field': ['get', 'name'], 'text-font': [font], 'text-size': size, 'text-max-width': 8 });
  const onLine = (size: number, spacing: number) => ({ ...text(size), 'symbol-placement': 'line', 'symbol-spacing': spacing });
  return [
    sym({ id: 'label-locality', 'source-layer': 'places', minzoom: 7, filter: ['==', ['get', 'kind'], 'locality'], layout: text(['interpolate', ['linear'], ['zoom'], 7, 12, 14, 18]), paint: labelPaint(PAL.text) }),
    sym({ id: 'label-hood', 'source-layer': 'places', minzoom: 13, filter: ['in', ['get', 'kind'], ['literal', ['neighbourhood', 'macrohood']]], layout: text(12), paint: labelPaint(PAL.textMuted) }),
    sym({
      id: 'label-road-main', 'source-layer': 'roads', minzoom: 12,
      filter: ['all', ['has', 'name'], ['in', ['get', 'kind'], ['literal', ['highway', 'major_road', 'medium_road']]]],
      layout: onLine(11.5, 300), paint: labelPaint(PAL.textMuted),
    }),
    sym({
      id: 'label-road-minor', 'source-layer': 'roads', minzoom: 15,
      filter: ['all', ['has', 'name'], ['in', ['get', 'kind'], ['literal', ['minor_road', 'other']]]],
      layout: onLine(11, 250), paint: labelPaint(PAL.textMuted),
    }),
    sym({ id: 'label-poi', 'source-layer': 'pois', minzoom: 15, filter: ['has', 'name'], layout: text(11), paint: labelPaint(PAL.textMuted) }),
  ];
}

/**
 * The basemap for the Protomaps schema. Without tiles: a plain background. Without a label font: no text (no glyph server needed);
 * with one (see tools/fetch-map-text.ps1): place, street and point-of-interest names.
 */
export function buildStyle(hasTiles: boolean, origin: string, labelFont: string | null = null): StyleSpecification {
  if (!hasTiles) {
    return { version: 8, sources: {}, layers: [{ id: 'bg', type: 'background', paint: { 'background-color': PAL.bg } }] };
  }
  return {
    version: 8,
    ...(labelFont ? { glyphs: origin + '/fonts/{fontstack}/{range}.pbf' } : {}),
    sources: {
      [SRC]: {
        type: 'vector',
        url: `pmtiles://${origin}${TILES_PATH}`,
        attribution:
          '<a href="https://protomaps.com" target="_blank" rel="noreferrer">Protomaps</a> © <a href="https://www.openstreetmap.org/copyright" target="_blank" rel="noreferrer">OpenStreetMap</a>',
      },
    },
    layers: [
      { id: 'bg', type: 'background', paint: { 'background-color': PAL.bg } },
      { id: 'landuse-green', type: 'fill', source: SRC, 'source-layer': 'landuse', filter: ['in', ['get', 'kind'], ['literal', parks]] as never, paint: { 'fill-color': PAL.green } },
      { id: 'water', type: 'fill', source: SRC, 'source-layer': 'water', paint: { 'fill-color': PAL.water } },
      { id: 'buildings', type: 'fill', source: SRC, 'source-layer': 'buildings', minzoom: 14, paint: { 'fill-color': PAL.building } },
      ...road('roads-minor', ['minor_road', 'other'], PAL.minorCase, PAL.minor, [[12, 0.5], [18, 6]], 12),
      ...road('roads-medium', ['medium_road'], PAL.mediumCase, PAL.medium, [[10, 0.8], [18, 9]], 10),
      ...road('roads-major', ['major_road'], PAL.majorCase, PAL.major, [[8, 0.8], [18, 12]], 8),
      ...road('roads-highway', ['highway'], PAL.highwayCase, PAL.highway, [[6, 0.8], [18, 14]]),
      ...(labelFont ? labels(labelFont) : []),
    ],
  };
}

const CSS_FALLBACK = { route: '#0e7c72', signal: '#f2a516' };

/** A colour of the app's theme (index.css), so that the map follows the interface. */
export function themeColor(name: string, fallback: string): string {
  if (typeof document === 'undefined') return fallback;
  return getComputedStyle(document.documentElement).getPropertyValue(name).trim() || fallback;
}

/** The three roads of a trip: the way to the pickup (signal amber), the trip itself (route teal), what has been driven (slate grey). */
export const tripColors = () => ({
  pickup: themeColor('--color-signal', CSS_FALLBACK.signal),
  trip: themeColor('--color-route', CSS_FALLBACK.route),
  traveled: PAL.textMuted,
});

export const LABELS_PATH = '/fonts/fonts.json';

/** The glyph font installed by tools/fetch-map-text.ps1, or null (then the map has no text). Needs the shaping plugin too. */
export async function probeLabels(): Promise<string | null> {
  try {
    const res = await fetch(LABELS_PATH, { cache: 'no-cache' });
    if (!res.ok) return null;
    const j = (await res.json()) as { fontstack?: unknown };
    return typeof j.fontstack === 'string' && j.fontstack !== '' ? j.fontstack : null;
  } catch {
    return null; // a missing file answers with index.html: not JSON
  }
}

export type Basemap = { hasTiles: boolean; labelFont: string | null };

/** What this installation has: the tile file, and the text files. */
export async function loadBasemap(): Promise<Basemap> {
  const hasTiles = await probeTiles();
  return { hasTiles, labelFont: hasTiles ? await probeLabels() : null };
}
