import maplibregl from 'maplibre-gl';
import { Protocol } from 'pmtiles';

let registered = false;

/** The pmtiles:// protocol may be registered only once per page; every map component shares this. */
export function registerPmtiles() {
  if (registered) return;
  maplibregl.addProtocol('pmtiles', new Protocol().tile);
  registered = true;
}

let rtl = false;

/** Persian text needs its letters joined and ordered right to left; MapLibre does that with this plugin (once per page). */
export function enableRtlText() {
  if (rtl) return;
  rtl = true;
  void maplibregl.setRTLTextPlugin(window.location.origin + '/rtl-text.js', true).catch(() => undefined);
}
