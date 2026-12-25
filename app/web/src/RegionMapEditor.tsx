import { useCallback, useEffect, useRef, useState } from 'react';
import maplibregl from 'maplibre-gl';
import 'maplibre-gl/dist/maplibre-gl.css';
import { createDraft, listBoundaries, publishBoundary, updateDraft, type Boundary, type Region } from './api';
import { buildStyle, loadBasemap } from './mapStyle';
import { enableRtlText, registerPmtiles } from './mapSetup';
import { checkMessages, checkPoints, fromGeometry, previewData, toPolygon, type LngLat } from './geo';

const SHIRAZ: LngLat = [52.5836, 29.5918];
const statusLabel = { DRAFT: 'پیش‌نویس', ACTIVE: 'فعال', ARCHIVED: 'بایگانی' } as const;

type SourceData = Parameters<maplibregl.GeoJSONSource['setData']>[0];

export default function RegionMapEditor({ region, onClose }: { region: Region; onClose: () => void }) {
  const box = useRef<HTMLDivElement>(null);
  const map = useRef<maplibregl.Map | null>(null);
  const markers = useRef<maplibregl.Marker[]>([]);
  const pointsRef = useRef<LngLat[]>([]);
  const [ready, setReady] = useState(false);
  const [points, setPoints] = useState<LngLat[]>([]);
  const [saved, setSaved] = useState('[]');
  const [current, setCurrent] = useState<Boundary | null>(null);
  const [name, setName] = useState(`محدودهٔ ${region.name}`);
  const [busy, setBusy] = useState(false);
  const [msg, setMsg] = useState('');
  const [warn, setWarn] = useState('');
  const [tiles, setTiles] = useState<boolean | null>(null);

  const commit = useCallback((next: LngLat[]) => {
    pointsRef.current = next;
    setPoints(next);
  }, []);

  const draw = useCallback((pts: LngLat[]) => {
    const src = map.current?.getSource('poly') as maplibregl.GeoJSONSource | undefined;
    src?.setData(previewData(pts) as unknown as SourceData);
  }, []);

  // map init: probe for the self-hosted tile archive first; fall back to a plain background
  useEffect(() => {
    if (!box.current) return;
    let cancelled = false;
    let m: maplibregl.Map | null = null;
    loadBasemap().then(({ hasTiles, labelFont }) => {
      if (cancelled || !box.current) return;
      if (hasTiles) registerPmtiles();
      if (labelFont) enableRtlText();
      setTiles(hasTiles);
      m = new maplibregl.Map({
        container: box.current,
        style: buildStyle(hasTiles, window.location.origin, labelFont),
        center: SHIRAZ,
        zoom: 12,
        attributionControl: { compact: true },
      });
      m.doubleClickZoom.disable();
      m.addControl(new maplibregl.NavigationControl({ showCompass: false }), 'top-left');
      m.on('load', () => {
        m!.addSource('poly', { type: 'geojson', data: previewData([]) as unknown as SourceData });
        m!.addLayer({ id: 'poly-fill', type: 'fill', source: 'poly', filter: ['==', '$type', 'Polygon'], paint: { 'fill-color': region.color, 'fill-opacity': 0.25 } });
        m!.addLayer({ id: 'poly-line', type: 'line', source: 'poly', paint: { 'line-color': region.color, 'line-width': 3 } });
        setReady(true);
      });
      m.on('click', (e) => {
        if ((e.originalEvent.target as HTMLElement).closest('.vertex')) return;
        commit([...pointsRef.current, [e.lngLat.lng, e.lngLat.lat]]);
      });
      map.current = m;
    });
    return () => {
      cancelled = true;
      markers.current = [];
      m?.remove();
      map.current = null;
      setReady(false);
    };
  }, [region.color, commit]);

  // load the latest boundary: DRAFT first, then ACTIVE, then anything
  useEffect(() => {
    if (!ready) return;
    let alive = true;
    listBoundaries(region.id).then((res) => {
      if (!alive) return;
      if (!res.data) {
        setMsg(res.message ?? 'دریافت محدوده انجام نشد');
        return;
      }
      const items = res.data.items;
      const b = items.find((x) => x.status === 'DRAFT') ?? items.find((x) => x.status === 'ACTIVE') ?? items[0] ?? null;
      setCurrent(b);
      if (!b?.geometry) return;
      setName(b.name);
      const parsed = fromGeometry(b.geometry);
      if (!parsed) return;
      setWarn(parsed.extraParts ? 'این محدوده چندبخشی یا سوراخ‌دار است؛ ویرایشگر فقط بخش اصلی را نگه می‌دارد.' : '');
      pointsRef.current = parsed.points;
      setPoints(parsed.points);
      setSaved(JSON.stringify(parsed.points));
      const bounds = new maplibregl.LngLatBounds(parsed.points[0], parsed.points[0]);
      parsed.points.forEach((p) => bounds.extend(p));
      map.current?.fitBounds(bounds, { padding: 40, animate: false });
    });
    return () => {
      alive = false;
    };
  }, [ready, region.id]);

  // keep polygon + draggable vertex markers in sync with points
  useEffect(() => {
    if (!ready || !map.current) return;
    draw(points);
    markers.current.forEach((mk) => mk.remove());
    markers.current = points.map((p, i) => {
      const el = document.createElement('div');
      el.className = 'vertex';
      el.style.cssText = `width:22px;height:22px;border-radius:50%;background:#fff;border:3px solid ${region.color};cursor:grab;box-sizing:border-box`;
      el.addEventListener('dblclick', (ev) => {
        ev.stopPropagation();
        commit(pointsRef.current.filter((_, k) => k !== i));
      });
      const mk = new maplibregl.Marker({ element: el, draggable: true }).setLngLat(p).addTo(map.current!);
      mk.on('drag', () => {
        const ll = mk.getLngLat();
        const live = pointsRef.current.map((q, k): LngLat => (k === i ? [ll.lng, ll.lat] : q));
        draw(live);
      });
      mk.on('dragend', () => {
        const ll = mk.getLngLat();
        commit(pointsRef.current.map((q, k): LngLat => (k === i ? [ll.lng, ll.lat] : q)));
      });
      return mk;
    });
  }, [points, ready, region.color, draw, commit]);

  const dirty = JSON.stringify(points) !== saved;
  const problem = points.length === 0 ? null : checkPoints(points);
  const canSave = !busy && problem === 'ok' && name.trim().length >= 2 && (dirty || current?.status !== 'DRAFT');

  async function save() {
    const geometry = toPolygon(points);
    if (!geometry) return;
    setBusy(true);
    setMsg('');
    const res =
      current?.status === 'DRAFT'
        ? await updateDraft(current.id, { name: name.trim(), geometry })
        : await createDraft(region.id, { name: name.trim(), geometry });
    setBusy(false);
    if (!res.data) {
      setMsg(res.message ?? 'ذخیره انجام نشد');
      return;
    }
    setCurrent(res.data);
    setSaved(JSON.stringify(points));
    setMsg('پیش‌نویس ذخیره شد');
  }

  async function publish() {
    if (!current || current.status !== 'DRAFT' || dirty) return;
    if (!window.confirm('منتشر شود؟ محدودهٔ فعال قبلی از همین لحظه جایگزین می‌شود.')) return;
    setBusy(true);
    setMsg('');
    const res = await publishBoundary(current.id);
    setBusy(false);
    if (!res.data) {
      setMsg(res.message ?? 'انتشار انجام نشد');
      return;
    }
    setCurrent(res.data);
    setMsg('محدوده منتشر شد');
  }

  const btn = 'rounded-md border border-ink/20 bg-white px-3 py-2 text-sm disabled:opacity-50';

  return (
    <section>
      <div className="mb-3 flex items-center justify-between gap-3">
        <h2 className="font-semibold">محدودهٔ {region.name}</h2>
        <button type="button" onClick={onClose} className="text-sm text-route underline">
          بازگشت
        </button>
      </div>

      <p className="mb-2 text-sm text-ink/70">
        روی نقشه کلیک کنید تا نقطه اضافه شود. نقطه‌ها را بکشید تا جابه‌جا شوند؛ برای حذف یک نقطه روی آن دوبار بزنید.
        {tiles === false && ' نقشهٔ زمینه فعال نیست (فایل tiles/shiraz.pmtiles پیدا نشد).'}
      </p>

      <div ref={box} dir="ltr" className="h-[60vh] min-h-72 w-full overflow-hidden rounded-lg border border-ink/10" />

      <div className="mt-3 flex flex-wrap items-center gap-2">
        <label className="flex min-w-48 flex-1 items-center gap-2 text-sm">
          نام
          <input
            value={name}
            onChange={(e) => setName(e.target.value)}
            className="w-full rounded-md border border-ink/20 bg-white px-3 py-2"
          />
        </label>
        <button type="button" className={btn} disabled={points.length === 0} onClick={() => commit(points.slice(0, -1))}>
          حذف آخرین نقطه
        </button>
        <button type="button" className={btn} disabled={points.length === 0} onClick={() => commit([])}>
          پاک‌کردن
        </button>
      </div>

      <div className="mt-3 flex flex-wrap items-center gap-2">
        <button type="button" onClick={save} disabled={!canSave} className="rounded-md bg-route px-4 py-2 font-semibold text-white disabled:opacity-50">
          {busy ? '…' : current?.status === 'DRAFT' ? 'ذخیرهٔ پیش‌نویس' : 'ذخیره به‌عنوان نسخهٔ جدید'}
        </button>
        <button type="button" onClick={publish} disabled={busy || current?.status !== 'DRAFT' || dirty} className={btn}>
          انتشار
        </button>
        <span className="text-sm text-ink/60">
          {points.length} نقطه
          {current && ` · نسخه ${current.version} (${statusLabel[current.status]})`}
          {dirty && ' · ذخیره‌نشده'}
        </span>
      </div>

      {problem && problem !== 'ok' && <p className="mt-2 text-sm text-red-700">{checkMessages[problem]}</p>}
      {warn && <p className="mt-2 text-sm text-amber-700">{warn}</p>}
      {msg && (
        <p role="status" className="mt-2 text-sm">
          {msg}
        </p>
      )}
    </section>
  );
}
