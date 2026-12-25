import maplibregl from 'maplibre-gl';
import 'maplibre-gl/dist/maplibre-gl.css';
import { useEffect, useRef, useState } from 'react';
import { enableRtlText, registerPmtiles } from './mapSetup';
import { buildStyle, loadBasemap } from './mapStyle';
import { boundsOf } from './tripMapUi';

type Spot = { lat: number; lng: number };

const dot = (color: string, label: string): HTMLElement => {
  const el = document.createElement('div');
  el.title = label;
  el.style.cssText = `width:18px;height:18px;border-radius:9999px;background:${color};border:3px solid #fff;box-shadow:0 0 0 1px rgba(0,0,0,.35)`;
  return el;
};

/** The recipient's map: where the parcel is going (red) and where the driver is now (dark). The map follows the driver without undoing the user's own zoom. */
export default function TrackMap({ destination, driver }: { destination: Spot; driver: Spot | null }) {
  const box = useRef<HTMLDivElement>(null);
  const map = useRef<maplibregl.Map | null>(null);
  const markers = useRef<{ dest?: maplibregl.Marker; driver?: maplibregl.Marker }>({});
  const fitted = useRef(false);
  const [ready, setReady] = useState(false);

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
        center: [destination.lng, destination.lat],
        zoom: 13,
        attributionControl: { compact: true },
      });
      m.addControl(new maplibregl.NavigationControl({ showCompass: false }), 'top-left');
      m.on('load', () => setReady(true));
      map.current = m;
    });
    return () => {
      cancelled = true;
      markers.current = {};
      m?.remove();
      map.current = null;
      setReady(false);
    };
    // the map is made once; the markers follow the props below
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  useEffect(() => {
    const m = map.current;
    if (!m || !ready) return;
    const put = (k: 'dest' | 'driver', pos: Spot | null, color: string, label: string) => {
      const cur = markers.current[k];
      if (!pos) {
        cur?.remove();
        delete markers.current[k];
        return;
      }
      if (cur) cur.setLngLat([pos.lng, pos.lat]);
      else markers.current[k] = new maplibregl.Marker({ element: dot(color, label) }).setLngLat([pos.lng, pos.lat]).addTo(m);
    };
    put('dest', destination, '#dc2626', 'مقصد');
    put('driver', driver, '#1b2428', 'راننده');
    if (!fitted.current && driver) {
      fitted.current = true;
      const b = boundsOf([[destination.lng, destination.lat], [driver.lng, driver.lat]]);
      if (b) m.fitBounds(b, { padding: 50, maxZoom: 16, duration: 0 });
    }
  }, [ready, destination, driver]);

  return <div ref={box} role="img" aria-label="نقشهٔ مسیر بسته" className="h-72 w-full overflow-hidden rounded-md border border-ink/10" />;
}
