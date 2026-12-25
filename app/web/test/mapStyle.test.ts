import { describe, expect, it } from 'vitest';
import { buildStyle, isPmtilesHeader } from '../src/mapStyle';

type Paintish = { id: string; type: string; layout?: Record<string, unknown>; paint?: Record<string, unknown> };

describe('isPmtilesHeader', () => {
  it('accepts the PMTiles magic', () => {
    expect(isPmtilesHeader(new TextEncoder().encode('PMTiles\u0003'))).toBe(true);
  });
  it('rejects html, short and empty input', () => {
    expect(isPmtilesHeader(new TextEncoder().encode('<!doctype html>'))).toBe(false);
    expect(isPmtilesHeader(new TextEncoder().encode('PMTil'))).toBe(false);
    expect(isPmtilesHeader(new Uint8Array())).toBe(false);
  });
});

describe('buildStyle', () => {
  it('without tiles is a plain background with no sources', () => {
    const s = buildStyle(false, 'http://x');
    expect(Object.keys(s.sources)).toHaveLength(0);
    expect(s.layers.map((l) => l.id)).toEqual(['bg']);
  });
  it('with tiles uses one pmtiles source and credits OSM', () => {
    const s = buildStyle(true, 'http://localhost:8080');
    expect(Object.keys(s.sources)).toEqual(['protomaps']);
    const src = s.sources.protomaps as { url: string; attribution: string };
    expect(src.url).toBe('pmtiles://http://localhost:8080/tiles/shiraz.pmtiles');
    expect(src.attribution).toContain('OpenStreetMap');
  });
  it('every data layer points at the protomaps source and no layer needs glyphs', () => {
    const s = buildStyle(true, 'http://x');
    for (const l of s.layers) {
      if (l.type !== 'background') expect((l as { source: string }).source).toBe('protomaps');
      expect(l.type).not.toBe('symbol');
    }
    expect(s.glyphs).toBeUndefined();
  });
});

describe('buildStyle: the quiet basemap', () => {
  it('has no yellow or orange road, so that the amber pickup road stands out', () => {
    const s = buildStyle(true, 'http://x');
    const colors = (s.layers as Paintish[]).filter((l) => l.id.startsWith('roads-')).map((l) => String(l.paint?.['line-color']));
    expect(colors.length).toBeGreaterThanOrEqual(8); // an outline and a fill for each of the four classes
    for (const old of ['#fde9b8', '#f9c97a', '#f2a516']) expect(colors).not.toContain(old);
  });
  it('draws every road class as an outline under its fill', () => {
    const ids = buildStyle(true, 'http://x').layers.map((l) => l.id);
    for (const k of ['minor', 'medium', 'major', 'highway']) expect(ids.indexOf(`roads-${k}-case`)).toBe(ids.indexOf(`roads-${k}`) - 1);
  });
  it('with a label font: glyphs from this site and names of places, streets and points of interest in that font', () => {
    const s = buildStyle(true, 'http://localhost:8080', 'Noto Sans Arabic Regular');
    expect(s.glyphs).toBe('http://localhost:8080/fonts/{fontstack}/{range}.pbf');
    const symbols = (s.layers as Paintish[]).filter((l) => l.type === 'symbol');
    expect(symbols.map((l) => l.id)).toEqual(['label-locality', 'label-hood', 'label-road-main', 'label-road-minor', 'label-poi']);
    for (const l of symbols) expect(l.layout?.['text-font']).toEqual(['Noto Sans Arabic Regular']);
  });
  it('without tiles there is no text even with a label font', () => {
    const s = buildStyle(false, 'http://x', 'Noto Sans Arabic Regular');
    expect(s.glyphs).toBeUndefined();
    expect(s.layers.map((l) => l.id)).toEqual(['bg']);
  });
});

