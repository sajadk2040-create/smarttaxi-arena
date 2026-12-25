import { useCallback, useEffect, useRef, useState } from 'react';
import {
  approveProposal, assignTrip, cancelTrip, getDispatchSettings, listProposals, rejectProposal, getTripDriver, listCandidates, listQueue, redispatchTrip, saveDispatchSettings,
  type BatchProposal, type Candidate, type DispatchRegion, type Trip, type TripDriver, type TripStatus,
} from './api';
import { formatJalaliDateTime } from './jalali';
import { alertUser, newIds } from './notify';
import { parseWaveSizes } from './offerUi';
import { faNumber, formatToman } from './pricingUi';
import { formatCountdown, formatDistance, secondsLeft, tripStatusLabel } from './tripUi';
import { usePolling } from './usePolling';
import TripMapBox from './TripMapBox';

const card = 'rounded-lg border border-ink/10 bg-white p-4';
const IN_PROGRESS: TripStatus[] = ['ACCEPTED', 'ARRIVED', 'ON_TRIP'];

type View = 'queue' | 'active' | 'booked';

const field = 'w-full rounded-md border border-ink/20 bg-white px-3 py-2 focus-visible:outline-2 focus-visible:outline-route';

/** How one region's automatic offers are paced: the window, the pause between waves, and how many drivers hold the trip in each wave. */
function PacingFields({ region, onSaved }: { region: DispatchRegion; onSaved: (r: DispatchRegion) => void }) {
  const [windowS, setWindowS] = useState(String(region.offerWindowSeconds));
  const [waveS, setWaveS] = useState(String(region.offerWaveSeconds));
  const [sizes, setSizes] = useState(region.offerWaveSizes.map((n) => faNumber(n)).join('، '));
  const [msg, setMsg] = useState('');
  const [saving, setSaving] = useState(false);

  async function save() {
    const w = Number(windowS);
    const v = Number(waveS);
    const z = parseWaveSizes(sizes);
    if (!Number.isInteger(w) || w < 30 || w > 900) return setMsg('مهلت کل باید بین ۳۰ تا ۹۰۰ ثانیه باشد');
    if (!Number.isInteger(v) || v < 5 || v > 300 || v > w) return setMsg('فاصلهٔ موج‌ها باید بین ۵ تا ۳۰۰ ثانیه و کمتر از مهلت کل باشد');
    if (!z) return setMsg('تعداد رانندگان هر موج را مثل ۳، ۵، ۸، ۱۲ بنویسید (هر عدد از قبلی کمتر نباشد، حداکثر ۸ موج، هر موج حداکثر ۵۰)');
    setSaving(true);
    setMsg('');
    const r = await saveDispatchSettings(region.id, { offerWindowSeconds: w, offerWaveSeconds: v, offerWaveSizes: z });
    setSaving(false);
    if (r.data) {
      onSaved(r.data);
      setMsg('ذخیره شد');
    } else {
      setMsg(r.message ?? 'ذخیره نشد');
    }
  }

  return (
    <div className="grid gap-2 rounded-md bg-paper p-3 text-sm">
      <label className="grid gap-1">
        مهلت کل برای پذیرش سفر (ثانیه)
        <input className={field} inputMode="numeric" value={windowS} onChange={(e) => setWindowS(e.target.value)} />
      </label>
      <label className="grid gap-1">
        فاصلهٔ بین موج‌ها (ثانیه)
        <input className={field} inputMode="numeric" value={waveS} onChange={(e) => setWaveS(e.target.value)} />
      </label>
      <label className="grid gap-1">
        تعداد رانندگان نزدیک در هر موج
        <input className={field} value={sizes} onChange={(e) => setSizes(e.target.value)} />
      </label>
      <button type="button" onClick={save} disabled={saving} className="justify-self-start rounded-md bg-route px-4 py-1.5 font-semibold text-white disabled:opacity-50">
        {saving ? '…' : 'ذخیرهٔ تنظیمات'}
      </button>
      {msg && (
        <p role="status" className={msg === 'ذخیره شد' ? 'text-route' : 'text-red-700'}>
          {msg}
        </p>
      )}
    </div>
  );
}

/** Automatic offers on top of a driver's batch that wait for a manager's yes; asks again every 10 seconds. */
function ProposalsCard() {
  const [items, setItems] = useState<BatchProposal[]>([]);
  const [busy, setBusy] = useState('');
  const [msg, setMsg] = useState('');
  const load = useCallback(async () => {
    const r = await listProposals();
    if (r.data) setItems(r.data.items);
  }, []);
  usePolling(load, 10000);

  async function decide(p: BatchProposal, yes: boolean) {
    setBusy(p.id);
    setMsg('');
    const r = yes ? await approveProposal(p.id) : await rejectProposal(p.id);
    setBusy('');
    if (!r.data) setMsg(r.message ?? 'انجام نشد');
    await load();
  }

  if (items.length === 0) return null;
  return (
    <section className={`grid gap-3 ring-2 ring-route ${card}`} aria-label="پیشنهادهای ارجاع چندتایی">
      <h2 className="font-semibold">منتظر تأیید شما ({faNumber(items.length)})</h2>
      {items.map((p) => (
        <div key={p.id} className="grid gap-2 rounded-md bg-paper p-3 text-sm">
          <p>
            افزودن بستهٔ <b>{p.tripCode}</b> ({formatToman(p.fare)}) به دور <b>{p.driver.fullName}</b> که الان {faNumber(p.driver.activeTrips)} سفر دارد
          </p>
          <p className="text-ink/70">
            {p.origin} ← {p.destination}
            {p.distanceMeters !== null && <span> · از آخرین بارگیری او {formatDistance(p.distanceMeters)} فاصله دارد</span>}
          </p>
          <div className="flex gap-2">
            <button type="button" disabled={busy === p.id} onClick={() => decide(p, true)} className="rounded-md bg-route px-4 py-1.5 font-semibold text-white disabled:opacity-50">
              تأیید
            </button>
            <button type="button" disabled={busy === p.id} onClick={() => decide(p, false)} className="rounded-md border border-ink/20 px-4 py-1.5 disabled:opacity-50">
              رد
            </button>
          </div>
        </div>
      ))}
      {msg && (
        <p role="alert" className="text-sm text-red-700">
          {msg}
        </p>
      )}
    </section>
  );
}

/** How many deliveries one driver of the region may carry at once (a ride is always one). */
function BatchField({ region, onSaved }: { region: DispatchRegion; onSaved: (r: DispatchRegion) => void }) {
  const [value, setValue] = useState(String(region.maxBatchTrips));
  const [auto, setAuto] = useState(region.autoBatch);
  const [approval, setApproval] = useState(region.autoBatchApproval);
  const [msg, setMsg] = useState('');
  async function save() {
    const n = Number(value);
    if (!Number.isInteger(n) || n < 1 || n > 8) return setMsg('عددی بین ۱ تا ۸ بنویسید');
    const r = await saveDispatchSettings(region.id, { maxBatchTrips: n, autoBatch: auto, autoBatchApproval: approval });
    if (r.data) {
      onSaved(r.data);
      setMsg('ذخیره شد');
    } else {
      setMsg(r.message ?? 'ذخیره نشد');
    }
  }
  return (
    <div className="grid gap-1 rounded-md bg-paper p-3 text-sm">
      <label className="grid gap-1">
        حداکثر بستهٔ همزمان برای هر راننده ({region.name})
        <input className={field} inputMode="numeric" value={value} onChange={(e) => setValue(e.target.value)} />
      </label>
      <p className="text-xs text-ink/60">۱ یعنی هر راننده یک بسته در هر لحظه. سفر مسافر همیشه یک‌راننده-یک‌سفر است.</p>
      <label className="flex items-start gap-2">
        <input type="checkbox" checked={auto} onChange={(e) => setAuto(e.target.checked)} />
        <span>در ارجاع خودکار، بستهٔ تازه به راننده‌ای که از قبل بسته دارد هم پیشنهاد شود (تا سقف بالا و تا وقتی بسته‌ای بارگیری‌نشده مانده)</span>
      </label>
      <label className={`flex items-start gap-2 ${auto ? '' : 'opacity-50'}`}>
        <input type="checkbox" checked={approval} disabled={!auto} onChange={(e) => setApproval(e.target.checked)} />
        <span>هر پیشنهاد چندتایی پیش از رسیدن به راننده به تأیید مدیر نیاز دارد</span>
      </label>
      <button type="button" onClick={save} className="justify-self-start rounded-md bg-route px-4 py-1.5 font-semibold text-white">
        ذخیره
      </button>
      {msg && (
        <p role="status" className={msg === 'ذخیره شد' ? 'text-route' : 'text-red-700'}>
          {msg}
        </p>
      )}
    </div>
  );
}

function AutoModeBar() {
  const [regions, setRegions] = useState<DispatchRegion[]>([]);
  const [error, setError] = useState('');

  useEffect(() => {
    getDispatchSettings().then((r) => r.data && setRegions(r.data.regions));
  }, []);

  async function toggle(region: DispatchRegion) {
    setError('');
    const r = await saveDispatchSettings(region.id, { mode: region.mode === 'AUTO' ? 'MANUAL' : 'AUTO' });
    if (r.data) setRegions((rs) => rs.map((x) => (x.id === region.id ? r.data! : x)));
    else setError(r.message ?? 'تغییر انجام نشد');
  }

  if (regions.length === 0) return null;
  return (
    <details className={`grid gap-2 ${card}`}>
      <summary className="cursor-pointer text-sm font-semibold">ارجاع خودکار و تعداد بستهٔ همزمان</summary>
      <div className="mt-3 grid gap-3">
        {regions.map((r) => (
          <div key={r.id} className="grid gap-2">
            <label className="flex items-center gap-2 text-sm">
              <input type="checkbox" checked={r.mode === 'AUTO'} onChange={() => toggle(r)} />
              {r.name}: سفر جدید برای چند راننده نزدیک ارسال شود
            </label>
            {r.mode === 'AUTO' && <PacingFields region={r} onSaved={(x) => setRegions((rs) => rs.map((y) => (y.id === x.id ? x : y)))} />}
            <BatchField region={r} onSaved={(x) => setRegions((rs) => rs.map((y) => (y.id === x.id ? x : y)))} />
          </div>
        ))}
        <p className="text-xs text-ink/60">
          سفر برای چند راننده آنلاین، آزاد و دارای موقعیت زنده فرستاده می‌شود و هر راننده‌ای که زودتر بپذیرد سفر برای او ثبت می‌شود. ابتدا به نزدیک‌ترین‌ها (مثلاً ۳ راننده)، سپس هر چند ثانیه به تعداد بیشتری (۵، ۸، …) تا مهلت کل؛ اگر تا آن موقع کسی نپذیرفت، سفر برای ارجاع دستی در صف می‌ماند.
        </p>
        {error && (
          <p role="alert" className="text-sm text-red-700">
            {error}
          </p>
        )}
      </div>
    </details>
  );
}

export default function DispatchPanel() {
  const [view, setView] = useState<View>('queue');
  const [items, setItems] = useState<Trip[] | null>(null);
  const [selected, setSelected] = useState<string | null>(null);
  const [candidates, setCandidates] = useState<Candidate[]>([]);
  const [driverInfo, setDriverInfo] = useState<TripDriver | null>(null);
  const [loadingC, setLoadingC] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const [reason, setReason] = useState('');
  const [now, setNow] = useState(Date.now());
  const knownWaiting = useRef<string[] | null>(null);

  const refresh = useCallback(async () => {
    if (view === 'queue') {
      const r = await listQueue();
      if (!r.data) {
        if (r.message) setError(r.message);
        return;
      }
      setItems(r.data.items);
      // a new request in the queue: tell the manager
      const waiting = r.data.items.filter((t) => t.status === 'REQUESTED').map((t) => t.id);
      if (knownWaiting.current && newIds(knownWaiting.current, waiting).length > 0) alertUser('سفر جدید در صف ارجاع');
      knownWaiting.current = waiting;
    } else if (view === 'booked') {
      const r = await listQueue('SCHEDULED');
      if (!r.data) {
        if (r.message) setError(r.message);
        return;
      }
      setItems([...r.data.items].sort((a, b) => (a.scheduledFor ?? '').localeCompare(b.scheduledFor ?? '')));
    } else {
      const rs = await Promise.all(IN_PROGRESS.map((s) => listQueue(s)));
      const all = rs.flatMap((r) => r.data?.items ?? []);
      all.sort((a, b) => a.requestedAt.localeCompare(b.requestedAt));
      if (rs.every((r) => r.data)) setItems(all);
      else setError(rs.find((r) => r.message)?.message ?? 'خواندن سفرها انجام نشد');
    }
  }, [view]);
  usePolling(refresh, 5000);

  useEffect(() => {
    const t = setInterval(() => setNow(Date.now()), 1000);
    return () => clearInterval(t);
  }, []);

  function changeView(v: View) {
    setView(v);
    setItems(null);
    setSelected(null);
    setError('');
  }

  const loadCandidates = useCallback(async (tripId: string) => {
    setLoadingC(true);
    const r = await listCandidates(tripId);
    setLoadingC(false);
    if (r.data) {
      setCandidates(r.data.items);
      setError('');
    } else {
      setCandidates([]);
      setError(r.message ?? 'فهرست رانندگان خوانده نشد');
    }
  }, []);

  function select(t: Trip) {
    setSelected(t.id);
    setCandidates([]);
    setDriverInfo(null);
    setReason('');
    if (t.status === 'SCHEDULED') return; // no driver yet: it joins the queue shortly before the booked time
    if (t.status === 'REQUESTED' || t.status === 'ASSIGNED') loadCandidates(t.id);
    else getTripDriver(t.id).then((r) => r.data && setDriverInfo(r.data));
  }

  async function assign(tripId: string, driverId: string) {
    setBusy(true);
    setError('');
    const r = await assignTrip(tripId, driverId);
    setBusy(false);
    if (!r.data) setError(r.message ?? 'ارجاع انجام نشد');
    await refresh();
    await loadCandidates(tripId);
  }

  async function redispatch(tripId: string) {
    setBusy(true);
    setError('');
    const r = await redispatchTrip(tripId);
    setBusy(false);
    if (!r.data) setError(r.message ?? 'ارسال دوباره انجام نشد');
    await refresh();
  }

  async function cancel(tripId: string) {
    if (!window.confirm('این سفر لغو شود؟')) return;
    setBusy(true);
    setError('');
    const r = await cancelTrip(tripId, reason.trim());
    setBusy(false);
    if (!r.data) {
      setError(r.message ?? 'لغو انجام نشد');
      return;
    }
    setSelected(null);
    setReason('');
    await refresh();
  }

  const tab = (id: View, label: string) => (
    <button
      type="button"
      onClick={() => changeView(id)}
      aria-pressed={view === id}
      className={`rounded-md border px-3 py-1.5 text-sm ${view === id ? 'border-route bg-route/10 font-bold text-route' : 'border-ink/20'}`}
    >
      {label}
    </button>
  );

  return (
    <section className="grid gap-4">
      <ProposalsCard />
      <AutoModeBar />
      <div className="flex items-center gap-2">
        <h2 className="me-auto font-semibold">سفرها</h2>
        {tab('queue', 'در صف')}
        {tab('active', 'در جریان')}
        {tab('booked', 'رزروها')}
      </div>
      {error && (
        <p role="alert" className="text-sm text-red-700">
          {error}
        </p>
      )}
      {items === null && !error && <p>در حال بارگذاری…</p>}
      {items !== null && items.length === 0 && (
        <p className={`${card} text-sm text-ink/70`}>{view === 'queue' ? 'سفر منتظری وجود ندارد.' : view === 'booked' ? 'رزروی ثبت نشده است.' : 'سفری در جریان نیست.'}</p>
      )}
      <ul className="grid gap-3">
        {(items ?? []).map((t) => {
          const open = selected === t.id;
          const canAssign = t.status === 'REQUESTED' || t.status === 'ASSIGNED';
          return (
            <li key={t.id} className={card}>
              <button type="button" onClick={() => (open ? setSelected(null) : select(t))} aria-expanded={open} className="grid w-full gap-1 text-start">
                <span className="flex items-center justify-between gap-3">
                  <b>{t.code}</b>
                  <span className="text-sm text-ink/60">{tripStatusLabel[t.status]}</span>
                </span>
                <span className="text-sm">
                  {t.origin.title} ← {t.destination.title}
                </span>
                <span className="text-sm text-ink/60">
                  {formatToman(t.estimatedFare)}، {faNumber(Math.round(t.estimatedDistanceMeters / 100) / 10)} کیلومتر،{' '}
                  {t.status === 'SCHEDULED' && t.scheduledFor ? `زمان رزرو ${formatJalaliDateTime(t.scheduledFor)}` : formatJalaliDateTime(t.requestedAt)}
                  {t.status === 'ASSIGNED' && ` — مهلت راننده ${formatCountdown(secondsLeft(t.offerExpiresAt, now))}`}
                </span>
                {t.status === 'REQUESTED' && t.offersClosed && <span className="text-sm text-red-700">هیچ راننده‌ای نپذیرفت؛ دستی ارجاع بدهید یا دوباره ارسال کنید</span>}
                {t.status === 'REQUESTED' && !t.offersClosed && (t.activeOffers ?? 0) > 0 && (
                  <span className="text-sm text-route">برای {faNumber(t.activeOffers ?? 0)} راننده نزدیک ارسال شده است</span>
                )}
              </button>

              {open && (
                <div className="mt-3 grid gap-3 border-t border-ink/10 pt-3">
                  <TripMapBox tripId={t.id} status={t.status} viewer="manager" />
                  {t.status === 'REQUESTED' && t.offersClosed && (
                    <button type="button" onClick={() => redispatch(t.id)} disabled={busy} className="justify-self-start rounded-md border border-route px-4 py-2 text-route disabled:opacity-50">
                      ارسال دوباره به رانندگان نزدیک
                    </button>
                  )}
                  {canAssign ? (
                    <div className="grid gap-2">
                      <div className="flex items-center justify-between">
                        <p className="text-sm font-semibold">رانندگان آنلاین و آزاد (نزدیک‌ترین اول)</p>
                        <button type="button" onClick={() => loadCandidates(t.id)} disabled={loadingC} className="text-sm text-route underline">
                          {loadingC ? '…' : 'تازه‌سازی'}
                        </button>
                      </div>
                      {!loadingC && candidates.length === 0 && <p className="text-sm text-ink/70">فعلاً راننده‌ای آنلاین و آزاد نیست.</p>}
                      <ul className="divide-y divide-ink/10">
                        {candidates.map((c) => (
                          <li key={c.driverId} className="flex items-center justify-between gap-3 py-2 text-sm">
                            <span>
                              <b>{c.fullName}</b> <span className="text-ink/60">{c.regionId ? '' : '(راننده آزاد)'}</span>
                              <br />
                              <span className="text-ink/60">
                                {[c.vehicle.brand, c.vehicle.model].filter(Boolean).join(' ')} {c.vehicle.plate ?? ''}
                              </span>
                              <br />
                              <span className="text-ink/60">
                                {c.distanceToOriginMeters !== null ? `${formatDistance(c.distanceToOriginMeters)} تا مبدأ` : 'موقعیت زنده نامشخص'}
                              </span>
                            </span>
                            <button
                              type="button"
                              onClick={() => assign(t.id, c.driverId)}
                              disabled={busy}
                              className="shrink-0 rounded-md bg-route px-3 py-1.5 font-semibold text-white disabled:opacity-50"
                            >
                              {t.status === 'ASSIGNED' ? 'ارجاع به این راننده' : 'ارجاع'}
                            </button>
                          </li>
                        ))}
                      </ul>
                    </div>
                  ) : t.status === 'SCHEDULED' ? (
                    <p className="text-sm text-ink/70">رزرو ثبت شده است؛ حدود ۱۵ دقیقه مانده به زمان رزرو وارد صف ارجاع می‌شود. تا آن موقع فقط لغو ممکن است.</p>
                  ) : (
                    <div className="text-sm">
                      {driverInfo?.driver ? (
                        <>
                          <p>
                            راننده: <b>{driverInfo.driver.fullName}</b>
                          </p>
                          <p className="text-ink/70">
                            {[driverInfo.driver.vehicle.brand, driverInfo.driver.vehicle.model, driverInfo.driver.vehicle.color].filter(Boolean).join(' ')}{' '}
                            {driverInfo.driver.vehicle.plate ? `— پلاک ${driverInfo.driver.vehicle.plate}` : ''}
                          </p>
                          <p className="text-ink/70">{driverInfo.location ? `آخرین موقعیت ${faNumber(driverInfo.location.ageSeconds)} ثانیه پیش` : 'موقعیت زنده در دسترس نیست'}</p>
                        </>
                      ) : (
                        <p className="text-ink/60">در حال خواندن اطلاعات راننده…</p>
                      )}
                    </div>
                  )}

                  <div className="grid gap-2 border-t border-ink/10 pt-3">
                    <label className="grid gap-1 text-sm">
                      دلیل لغو (حداقل ۳ حرف؛ برای مسافر نمایش داده می‌شود)
                      <input
                        className="w-full rounded-md border border-ink/20 bg-white px-3 py-2 focus-visible:outline-2 focus-visible:outline-route"
                        value={reason}
                        onChange={(e) => setReason(e.target.value)}
                        maxLength={200}
                      />
                    </label>
                    <button
                      type="button"
                      onClick={() => cancel(t.id)}
                      disabled={busy || reason.trim().length < 3}
                      className="rounded-md border border-red-300 px-4 py-2 text-red-700 disabled:opacity-50"
                    >
                      لغو سفر
                    </button>
                  </div>
                </div>
              )}
            </li>
          );
        })}
      </ul>
    </section>
  );
}
