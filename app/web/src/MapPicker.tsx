import { useEffect, useRef, useState } from 'react';
import maplibregl from 'maplibre-gl';
import 'maplibre-gl/dist/maplibre-gl.css';
import type { ServiceArea } from './api';
import { boundsOf } from './areas';
import type { LngLat } from './geo';
import { enableRtlText, registerPmtiles } from './mapSetup';
import { buildStyle, loadBasemap } from './mapStyle';

const NO_AREAS: ServiceArea[] = [];
const SHIRAZ: LngLat = [52.5836, 29.5918];

function pin(color: string) {
  const el = document.createElement('div');
  el.style.cssText = `width:18px;height:18px;border-radius:9999px;background:${color};border:3px solid #fff;box-shadow:0 1px 4px rgba(0,0,0,.4)`;
  return el;
}

type Props = {
  origin: LngLat | null;
  destination: LngLat | null;
  /** without it the map is read-only */
  onPick?: (p: LngLat) => void;
  /** the driver's live position */
  driver?: LngLat | null;
  /** shaded service areas */
  areas?: ServiceArea[];
  height?: string;
};

type SourceData = Parameters<maplibregl.GeoJSONSource['setData']>[0];

export default function MapPicker({ origin, destination, onPick, driver = null, areas = NO_AREAS, height = 'h-72' }: Props) {
  const box = useRef<HTMLDivElement>(null);
  const map = useRef<maplibregl.Map | null>(null);
  const pickRef = useRef(onPick);
  const fitted = useRef(false);
  const markers = useRef<{ o?: maplibregl.Marker; d?: maplibregl.Marker; v?: maplibregl.Marker }>({});
  const [ready, setReady] = useState(false);
  const [tiles, setTiles] = useState<boolean | null>(null);

  useEffect(() => {
    pickRef.current = onPick;
  });

  useEffect(() => {
    if (!box.current) return;
    let cancelled = false;
    loadBasemap().then(({ hasTiles, labelFont }) => {
      if (cancelled || !box.current) return;
      if (hasTiles) registerPmtiles();
      if (labelFont) enableRtlText();
      setTiles(hasTiles);
      const m = new maplibregl.Map({
        container: box.current,
        style: buildStyle(hasTiles, window.location.origin, labelFont),
        center: SHIRAZ,
        zoom: 12,
        attributionControl: { compact: true },
      });
      m.addControl(new maplibregl.NavigationControl({ showCompass: false }), 'top-left');
      m.on('click', (e) => pickRef.current?.([e.lngLat.lng, e.lngLat.lat]));
      m.on('load', () => setReady(true));
      map.current = m;
    });
    return () => {
      cancelled = true;
      markers.current = {};
      fitted.current = false;
      map.current?.remove();
      map.current = null;
    };
  }, []);

  // service areas: shaded fill and outline, and zoom to them once
  useEffect(() => {
    const m = map.current;
    if (!m || !ready) return;
    const data = {
      type: 'FeatureCollection',
      features: areas.map((a) => ({ type: 'Feature', properties: { color: a.color }, geometry: a.geometry })),
    } as unknown as SourceData;
    const src = m.getSource('areas') as maplibregl.GeoJSONSource | undefined;
    if (src) src.setData(data);
    else {
      m.addSource('areas', { type: 'geojson', data });
      const color = ['coalesce', ['get', 'color'], '#0e7c72'] as never;
      m.addLayer({ id: 'areas-fill', type: 'fill', source: 'areas', paint: { 'fill-color': color, 'fill-opacity': 0.18 } });
      m.addLayer({ id: 'areas-line', type: 'line', source: 'areas', paint: { 'line-color': color, 'line-width': 2 } });
    }
    if (!fitted.current && areas.length > 0 && !origin) {
      const b = boundsOf(areas.map((a) => a.geometry));
      if (b) {
        m.fitBounds([[b[0], b[1]], [b[2], b[3]]], { padding: 30, maxZoom: 15, duration: 0 });
        fitted.current = true;
      }
    }
  }, [areas, ready, origin]);

  useEffect(() => {
    const m = map.current;
    if (!m || !ready) return;
    const sync = (key: 'o' | 'd' | 'v', pos: LngLat | null, color: string) => {
      const cur = markers.current[key];
      if (!pos) {
        cur?.remove();
        markers.current[key] = undefined;
      } else if (cur) cur.setLngLat(pos);
      else markers.current[key] = new maplibregl.Marker({ element: pin(color) }).setLngLat(pos).addTo(m);
    };
    sync('o', origin, '#0e7c72');
    sync('d', destination, '#f2a516');
    sync('v', driver, '#1b2428');
  }, [origin, destination, driver, ready]);

  return (
    <div>
      <div ref={box} className={`${height} w-full overflow-hidden rounded-lg border border-ink/10`} />
      {tiles === false && <p className="mt-1 text-xs text-ink/60">نقشهٔ آفلاین نصب نیست؛ فقط پس‌زمینهٔ ساده نمایش داده می‌شود.</p>}
    </div>
  );
}
