import maplibregl from 'maplibre-gl';
import 'maplibre-gl/dist/maplibre-gl.css';
import { useEffect, useRef, useState } from 'react';
import { getTripMap, type TripMapData, type TripStatus } from './api';
import { enableRtlText, registerPmtiles } from './mapSetup';
import { buildStyle, loadBasemap, tripColors } from './mapStyle';
import { boundsOf, distanceText, driverDotLabel, legText, mapPoints, pickupHeadline, pickupRoadLabel, type MapViewer } from './tripMapUi';
import { usePolling } from './usePolling';

type SourceData = Parameters<maplibregl.GeoJSONSource['setData']>[0];
type Spot = { lat: number; lng: number };

const lineData = (coords: [number, number][] | undefined) =>
  ({
    type: 'FeatureCollection',
    features: coords && coords.length > 1 ? [{ type: 'Feature', properties: {}, geometry: { type: 'LineString', coordinates: coords } }] : [],
  }) as unknown as SourceData;

function dot(color: string, label: string): HTMLElement {
  const el = document.createElement('div');
  el.title = label;
  el.style.cssText = `width:18px;height:18px;border-radius:9999px;background:${color};border:3px solid #fff;box-shadow:0 0 0 1px rgba(0,0,0,.35)`;
  return el;
}

const swatch = (color: string, dashed = false) => (
  <span
    className="me-2 inline-block h-1 w-6 align-middle"
    style={dashed ? { backgroundImage: `repeating-linear-gradient(90deg, ${color} 0 6px, transparent 6px 9px)` } : { background: color }}
  />
);

/**
 * A map of a trip: the pickup (green), the destination (red), the driver (dark), the road to the pickup (amber, dashed),
 * the road of the trip (teal), and what has been driven so far (grey). The colours come from the app's theme, over a quiet basemap.
 * Zoom with the + and − buttons, two fingers or the wheel, or open it large. Without the tile file the roads still show on a plain background.
 */
export default function TripMap({ tripId, status, viewer, tall = false }: { tripId: string; status: TripStatus; viewer: MapViewer; tall?: boolean }) {
  const box = useRef<HTMLDivElement>(null);
  const map = useRef<maplibregl.Map | null>(null);
  const markers = useRef<Partial<Record<'origin' | 'dest' | 'me', maplibregl.Marker>>>({});
  const fitted = useRef('');
  const colors = useRef(tripColors());
  const [data, setData] = useState<TripMapData | null>(null);
  const [ready, setReady] = useState(false);
  const [error, setError] = useState('');
  const [big, setBig] = useState(false);
  const moving = status === 'ASSIGNED' || status === 'ACCEPTED' || status === 'ON_TRIP';

  usePolling(async () => {
    const r = await getTripMap(tripId);
    if (r.data) {
      setData(r.data);
      setError('');
    } else {
      setError(r.message ?? 'نقشه بارگذاری نشد');
    }
  }, moving ? 15000 : 60000);

  useEffect(() => {
    if (!box.current) return;
    let cancelled = false;
    let m: maplibregl.Map | null = null;
    loadBasemap().then(({ hasTiles, labelFont }) => {
      if (cancelled || !box.current) return;
      if (hasTiles) registerPmtiles();
      if (labelFont) enableRtlText();
      m = new maplibregl.Map({
        container: box.current,
        style: buildStyle(hasTiles, window.location.origin, labelFont),
        center: [52.54, 29.61],
        zoom: 12,
        attributionControl: { compact: true },
      });
      m.addControl(new maplibregl.NavigationControl({ showCompass: false }), 'top-left');
      m.on('load', () => {
        const c = colors.current;
        const layout = { 'line-cap': 'round' as const, 'line-join': 'round' as const };
        for (const id of ['pickup', 'trip', 'traveled']) m!.addSource(id, { type: 'geojson', data: lineData(undefined) });
        // each road has a white outline so that it reads over any street of the basemap
        m!.addLayer({ id: 'pickup-casing', type: 'line', source: 'pickup', layout, paint: { 'line-color': '#ffffff', 'line-width': 8 } });
        m!.addLayer({ id: 'pickup-line', type: 'line', source: 'pickup', layout, paint: { 'line-color': c.pickup, 'line-width': 5, 'line-dasharray': [2, 1.5] } });
        m!.addLayer({ id: 'trip-casing', type: 'line', source: 'trip', layout, paint: { 'line-color': '#ffffff', 'line-width': 8 } });
        m!.addLayer({ id: 'trip-line', type: 'line', source: 'trip', layout, paint: { 'line-color': c.trip, 'line-width': 5 } });
        m!.addLayer({ id: 'traveled-casing', type: 'line', source: 'traveled', layout, paint: { 'line-color': '#ffffff', 'line-width': 8 } });
        m!.addLayer({ id: 'traveled-line', type: 'line', source: 'traveled', layout, paint: { 'line-color': c.traveled, 'line-width': 5 } });
        setReady(true);
      });
      map.current = m;
    });
    return () => {
      cancelled = true;
      markers.current = {};
      m?.remove();
      map.current = null;
      setReady(false);
    };
  }, []);

  useEffect(() => {
    const m = map.current;
    if (!m || !ready || !data) return;
    (m.getSource('pickup') as maplibregl.GeoJSONSource).setData(lineData(data.pickup?.coordinates));
    (m.getSource('trip') as maplibregl.GeoJSONSource).setData(lineData(data.trip.coordinates));
    (m.getSource('traveled') as maplibregl.GeoJSONSource).setData(lineData(data.traveled?.coordinates));
    const put = (k: 'origin' | 'dest' | 'me', pos: Spot | null, color: string, label: string) => {
      const cur = markers.current[k];
      if (!pos) {
        cur?.remove();
        delete markers.current[k];
        return;
      }
      if (cur) cur.setLngLat([pos.lng, pos.lat]);
      else markers.current[k] = new maplibregl.Marker({ element: dot(color, label) }).setLngLat([pos.lng, pos.lat]).addTo(m);
    };
    put('origin', data.origin, '#16a34a', 'مبدأ');
    put('dest', data.destination, '#dc2626', 'مقصد');
    put('me', data.driverLocation, '#1b2428', driverDotLabel(viewer));
    // fit once per stage; later refreshes must not undo the user's own zoom
    const key = `${tripId}:${status}:${data.pickup ? 'pickup' : 'none'}`;
    if (fitted.current !== key) {
      fitted.current = key;
      const b = boundsOf(mapPoints(data));
      if (b) m.fitBounds(b, { padding: 40, maxZoom: 16, duration: 0 });
    }
  }, [data, ready, tripId, status, viewer]);

  useEffect(() => {
    map.current?.resize();
  }, [big]);

  const approximate = data !== null && (data.trip.source === 'STRAIGHT_LINE' || data.pickup?.source === 'STRAIGHT_LINE');
  const c = colors.current;

  return (
    <div className="grid gap-2">
      {data?.pickup && (
        <p className="text-sm">
          <b>{pickupHeadline(viewer, data.pickup)}</b>
        </p>
      )}
      {viewer === 'driver' && data && !data.pickup && (status === 'ASSIGNED' || status === 'ACCEPTED') && !data.driverLocation && (
        <p className="text-sm text-red-700">موقعیت شما هنوز ثبت نشده؛ موقعیت‌یابی (GPS) را روشن کنید تا فاصله تا مبدأ نشان داده شود.</p>
      )}
      {error && <p className="text-sm text-red-700">{error}</p>}
      <div className="relative">
        <div ref={box} role="img" aria-label="نقشهٔ مسیر سفر" className={`${big ? 'h-[75vh]' : tall ? 'h-80' : 'h-64'} w-full overflow-hidden rounded-md border border-ink/10`} />
        <button type="button" onClick={() => setBig((b) => !b)} className="absolute end-2 top-2 rounded-md border border-ink/10 bg-white px-2 py-1 text-xs shadow">
          {big ? 'کوچک کردن' : 'بزرگ‌نمایی نقشه'}
        </button>
      </div>
      {data && (
        <ul className="grid gap-1 text-xs text-ink/70">
          {data.pickup && (
            <li>
              {swatch(c.pickup, true)}
              {pickupRoadLabel(viewer)} (خط‌چین): {legText(data.pickup)}
            </li>
          )}
          <li>
            {swatch(c.trip)}
            مسیر مبدأ تا مقصد: {legText(data.trip)}
          </li>
          {data.traveled && (
            <li>
              {swatch(c.traveled)}
              مسافت طی‌شده: {distanceText(data.traveled.distanceMeters)}
            </li>
          )}
          <li>
            سبز: مبدأ، قرمز: مقصد{data.driverLocation ? `، مشکی: ${driverDotLabel(viewer)}` : ''}. با دو انگشت یا دکمه‌های + و − بزرگ‌نمایی کنید.
          </li>
          {approximate && <li className="text-red-700">مسیریاب در دسترس نیست؛ خط‌ها مستقیم و فاصله‌ها تقریبی است.</li>}
        </ul>
      )}
    </div>
  );
}
