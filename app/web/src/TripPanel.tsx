import { useCallback, useEffect, useRef, useState, type FormEvent } from 'react';
import { cancelTrip, getTrip, getTripDriver, getWallet, listServiceAreas, myScheduledTrips, myTrips, requestTrip, type Place, type ServiceArea, type Trip, type TripDriver, type TripStatus } from './api';
import { coverState } from './areas';
import JalaliDateInput from './JalaliDateInput';
import type { LngLat } from './geo';
import { formatJalaliDateTime } from './jalali';
import MapPicker from './MapPicker';
import RatingBox from './RatingBox';
import { faNumber, formatToman } from './pricingUi';
import { payLabel } from './financeUi';
import { alertUser } from './notify';
import { bookingIso, bookingProblem, deliveryStateText, estimateRoute, eventLabel, formatDistance, haversineMeters, isMobileNumber, newRequestId, statusChangeMessage, isActiveStatus, passengerCanCancel, passengerHint, tripStatusLabel } from './tripUi';
import { usePolling } from './usePolling';
import TripMapBox from './TripMapBox';
import ShareLink from './ShareLink';
import EtaCard from './EtaCard';

const input = 'w-full rounded-md border border-ink/20 bg-white px-3 py-2 focus-visible:outline-2 focus-visible:outline-route';
const card = 'rounded-lg border border-ink/10 bg-white p-4';
const NO_AREAS: ServiceArea[] = [];
const coords = (p: LngLat) => `${p[1].toFixed(5)}, ${p[0].toFixed(5)}`;

function RequestForm({ onCreated, onBooked }: { onCreated: (t: Trip) => void; onBooked: (t: Trip) => void }) {
  const [later, setLater] = useState(false);
  const [bookDate, setBookDate] = useState('');
  const [bookTime, setBookTime] = useState('');
  const bookAt = later ? bookingIso(bookDate, bookTime) : '';
  const bookError = later ? bookingProblem(bookAt) : '';
  const [origin, setOrigin] = useState<LngLat | null>(null);
  const [dest, setDest] = useState<LngLat | null>(null);
  const [mode, setMode] = useState<'origin' | 'dest'>('origin');
  const [originName, setOriginName] = useState('');
  const [destName, setDestName] = useState('');
  const [note, setNote] = useState('');
  const [kind, setKind] = useState<'RIDE' | 'DELIVERY'>('RIDE');
  const [recipientName, setRecipientName] = useState('');
  const [recipientPhone, setRecipientPhone] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const [areas, setAreas] = useState<ServiceArea[] | null>(null);
  const [pay, setPay] = useState<'CASH' | 'ONLINE'>('CASH');
  const [balance, setBalance] = useState<number | null>(null);
  const requestId = useRef(newRequestId());

  useEffect(() => {
    listServiceAreas().then((r) => setAreas(r.data?.items ?? []));
    getWallet().then((r) => r.data && setBalance(r.data.balance));
  }, []);

  const noAreas = areas !== null && areas.length === 0;
  const outside = areas !== null && coverState(origin, areas) === 'outside';

  function pick(p: LngLat) {
    if (mode === 'origin') {
      setOrigin(p);
      setMode('dest');
    } else setDest(p);
  }

  const route = origin && dest ? estimateRoute(origin, dest) : null;
  const place = (p: LngLat, name: string, fallback: string): Place => ({
    title: name.trim() || fallback,
    address: name.trim() || coords(p),
    lat: p[1],
    lng: p[0],
  });

  async function submit(e: FormEvent) {
    e.preventDefault();
    if (!origin || !dest || !route) return;
    if (later && bookError) {
      setError(bookError);
      return;
    }
    if (kind === 'DELIVERY' && (!recipientName.trim() || !isMobileNumber(recipientPhone))) {
      setError('نام گیرندهٔ بسته و شمارهٔ موبایل معتبر او را وارد کنید؛ کد تحویل به این شماره پیامک می‌شود.');
      return;
    }
    setBusy(true);
    setError('');
    const res = await requestTrip({
      clientRequestId: requestId.current,
      tripType: kind === 'DELIVERY' ? 'DELIVERY' : 'ONE_WAY',
      ...(kind === 'DELIVERY' ? { recipientName: recipientName.trim(), recipientPhone: recipientPhone.trim() } : {}),
      paymentMethod: pay,
      origin: place(origin, originName, 'مبدأ روی نقشه'),
      destination: place(dest, destName, 'مقصد روی نقشه'),
      estimatedDistanceMeters: route.distanceMeters,
      estimatedDurationMinutes: route.durationMinutes,
      ...(note.trim() ? { passengerNote: note.trim() } : {}),
      ...(later ? { scheduledFor: bookAt } : {}),
    });
    setBusy(false);
    if (res.data) {
      requestId.current = newRequestId();
      if (res.data.status === 'SCHEDULED') onBooked(res.data);
      else onCreated(res.data);
    } else setError(res.message ?? 'ثبت درخواست انجام نشد');
  }

  const tab = (id: 'origin' | 'dest', label: string) => (
    <button
      type="button"
      onClick={() => setMode(id)}
      aria-pressed={mode === id}
      className={`flex-1 rounded-md border px-3 py-2 text-sm ${mode === id ? 'border-route bg-route/10 font-bold text-route' : 'border-ink/20'}`}
    >
      {label} {(id === 'origin' ? origin : dest) ? '✓' : ''}
    </button>
  );

  return (
    <form onSubmit={submit} className={`grid gap-3 ${card}`}>
      <div className="flex gap-2" role="group" aria-label="نوع درخواست">
        {([['RIDE', 'سفر با خودرو'], ['DELIVERY', 'ارسال بسته']] as const).map(([k, label]) => (
          <button
            key={k}
            type="button"
            onClick={() => setKind(k)}
            aria-pressed={kind === k}
            className={`flex-1 rounded-md border px-3 py-2 ${kind === k ? 'border-route bg-route/10 font-bold text-route' : 'border-ink/20'}`}
          >
            {label}
          </button>
        ))}
      </div>
      <h2 className="font-semibold">{kind === 'DELIVERY' ? 'درخواست ارسال بسته' : 'درخواست سفر'}</h2>
      <p className="text-sm text-ink/70">ابتدا مبدأ و سپس مقصد را روی نقشه لمس کنید. برای تغییر هر نقطه، دکمهٔ آن را بزنید و دوباره روی نقشه لمس کنید.</p>
      <div className="flex gap-2">
        {tab('origin', 'مبدأ')}
        {tab('dest', 'مقصد')}
      </div>
      <MapPicker origin={origin} destination={dest} onPick={pick} areas={areas ?? NO_AREAS} />
      {areas !== null && areas.length > 0 && <p className="text-xs text-ink/60">ناحیهٔ رنگی روی نقشه، محدودهٔ خدمات است؛ مبدأ باید داخل آن باشد.</p>}
      {noAreas && (
        <p role="alert" className="text-sm text-red-700">
          هنوز هیچ محدودهٔ خدماتی فعال نشده است. مدیر باید محدودهٔ یک منطقه را منتشر کند.
        </p>
      )}
      {outside && (
        <p role="alert" className="text-sm text-red-700">
          مبدأ انتخابی خارج از محدودهٔ خدمات است. نقطه‌ای داخل ناحیهٔ رنگی نقشه را انتخاب کنید.
        </p>
      )}
      <div className="grid gap-3 sm:grid-cols-2">
        <label className="grid gap-1 text-sm">
          نام یا نشانی مبدأ (اختیاری)
          <input className={input} value={originName} onChange={(e) => setOriginName(e.target.value)} maxLength={120} />
        </label>
        <label className="grid gap-1 text-sm">
          نام یا نشانی مقصد (اختیاری)
          <input className={input} value={destName} onChange={(e) => setDestName(e.target.value)} maxLength={120} />
        </label>
      </div>
      <fieldset className="grid gap-1 text-sm">
        <legend className="mb-1">روش پرداخت</legend>
        <div className="flex gap-2">
          {(['CASH', 'ONLINE'] as const).map((m) => (
            <button
              key={m}
              type="button"
              onClick={() => setPay(m)}
              aria-pressed={pay === m}
              className={`flex-1 rounded-md border px-3 py-2 ${pay === m ? 'border-route bg-route/10 font-bold text-route' : 'border-ink/20'}`}
            >
              {payLabel(m)}
              {m === 'ONLINE' && balance !== null ? ` (${formatToman(balance)})` : ''}
            </button>
          ))}
        </div>
        {pay === 'ONLINE' && <span className="text-ink/60">کرایه پس از پایان سفر از کیف پول کم می‌شود؛ موجودی باید دست‌کم برابر برآورد کرایه باشد.</span>}
      </fieldset>
      {kind === 'DELIVERY' && (
        <div className="grid gap-3 rounded-md bg-paper p-3 sm:grid-cols-2">
          <label className="grid gap-1 text-sm">
            نام گیرندهٔ بسته
            <input className={input} value={recipientName} onChange={(e) => setRecipientName(e.target.value)} maxLength={80} />
          </label>
          <label className="grid gap-1 text-sm">
            موبایل گیرنده
            <input className={input} dir="ltr" inputMode="tel" value={recipientPhone} onChange={(e) => setRecipientPhone(e.target.value)} placeholder="09123456789" />
          </label>
          <p className="text-xs text-ink/70 sm:col-span-2">هنگام رسیدن راننده به مقصد، یک کد ۵ رقمی به این شماره پیامک می‌شود. گیرنده پس از دریافت بسته کد را به راننده می‌گوید و تحویل ثبت می‌شود.</p>
        </div>
      )}
      <label className="grid gap-1 text-sm">
        {kind === 'DELIVERY' ? 'توضیح دربارهٔ بسته و راننده (اختیاری)' : 'توضیح برای راننده (اختیاری)'}
        <input className={input} value={note} onChange={(e) => setNote(e.target.value)} maxLength={300} />
      </label>
      <fieldset className="grid gap-2 text-sm">
        <legend className="mb-1">زمان سفر</legend>
        <div className="flex gap-2">
          {([false, true] as const).map((v) => (
            <button
              key={String(v)}
              type="button"
              onClick={() => setLater(v)}
              aria-pressed={later === v}
              className={`flex-1 rounded-md border px-3 py-2 ${later === v ? 'border-route bg-route/10 font-bold text-route' : 'border-ink/20'}`}
            >
              {v ? 'رزرو برای بعد' : 'همین الان'}
            </button>
          ))}
        </div>
        {later && (
          <div className="grid gap-2 sm:grid-cols-2">
            <JalaliDateInput label="تاریخ سفر" yearsBack={0} yearsAhead={1} onChange={setBookDate} />
            <label className="grid gap-1">
              ساعت (به وقت تهران)
              <input type="time" className={input} value={bookTime} onChange={(e) => setBookTime(e.target.value)} />
            </label>
            {bookDate && bookTime && bookError && (
              <p role="alert" className="text-red-700 sm:col-span-2">
                {bookError}
              </p>
            )}
          </div>
        )}
      </fieldset>
      {route && (
        <p className="rounded-md bg-paper p-3 text-sm">
          مسافت تقریبی {faNumber(Math.round(route.distanceMeters / 100) / 10)} کیلومتر و زمان تقریبی {faNumber(route.durationMinutes)} دقیقه. کرایهٔ برآوردی پس از ثبت نمایش داده می‌شود و تا پیش از رسیدن راننده می‌توانید سفر را لغو کنید. پرداخت فعلاً نقدی است.
        </p>
      )}
      {error && (
        <p role="alert" className="text-sm text-red-700">
          {error}
        </p>
      )}
      <button type="submit" disabled={busy || !route || noAreas || outside} className="rounded-md bg-route px-4 py-2 font-semibold text-white disabled:opacity-50">
        {busy ? '…' : later ? 'ثبت رزرو' : kind === 'DELIVERY' ? 'ثبت درخواست ارسال بسته' : 'ثبت درخواست سفر'}
      </button>
    </form>
  );
}

const TRACKED = ['ACCEPTED', 'ARRIVED', 'ON_TRIP'];

function DriverInfo({ trip }: { trip: Trip }) {
  const [info, setInfo] = useState<TripDriver | null>(null);
  usePolling(async () => {
    const r = await getTripDriver(trip.id);
    if (r.data) setInfo(r.data);
  }, 5000);
  if (!info?.driver) return null;
  const { driver, location } = info;
  const pos: LngLat | null = location ? [location.lng, location.lat] : null;
  const toOrigin = pos ? haversineMeters(pos, [trip.origin.lng, trip.origin.lat]) : null;
  const v = driver.vehicle;
  return (
    <div className="grid gap-2 rounded-md border border-ink/10 p-3 text-sm">
      <p>
        <b>{driver.fullName}</b>
        {driver.rating && driver.rating.count > 0 && driver.rating.average !== null && (
          <span className="ms-2 text-ink/60">
            ★ {faNumber(driver.rating.average)} ({faNumber(driver.rating.count)} نظر)
          </span>
        )}
      </p>
      <p className="text-ink/70">{[v.brand, v.model, v.color].filter(Boolean).join(' ')} {v.plate ? `— پلاک ${v.plate}` : ''}</p>
      {trip.status === 'ACCEPTED' && toOrigin !== null && <p>فاصلهٔ راننده تا مبدأ: {formatDistance(toOrigin)}</p>}
      {pos ? (
        <MapPicker origin={[trip.origin.lng, trip.origin.lat]} destination={[trip.destination.lng, trip.destination.lat]} driver={pos} height="h-60" />
      ) : (
        <p className="text-ink/60">موقعیت زندهٔ راننده فعلاً در دسترس نیست.</p>
      )}
    </div>
  );
}

function TripCard({ trip, onChanged, onNew }: { trip: Trip; onChanged: (t: Trip) => void; onNew: () => void }) {
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');

  async function cancel() {
    if (!window.confirm('سفر لغو شود؟')) return;
    setBusy(true);
    setError('');
    const res = await cancelTrip(trip.id);
    setBusy(false);
    if (res.data) onChanged(res.data);
    else setError(res.message ?? 'لغو انجام نشد');
  }

  const done = trip.status === 'COMPLETED';
  return (
    <section className={`grid gap-3 ${card}`} aria-live="polite">
      <div className="flex items-start justify-between gap-3">
        <div>
          <p className="text-sm text-ink/60">سفر {trip.code}</p>
          <p className="text-lg font-bold">{tripStatusLabel[trip.status]}</p>
        </div>
        <span className={`mt-1 size-3 rounded-full ${isActiveStatus(trip.status) ? 'bg-signal' : done ? 'bg-route' : 'bg-slate-400'}`} />
      </div>
      <p className="text-sm">{passengerHint(trip.status)}</p>
      <p className="text-sm text-ink/60">پرداخت: {payLabel(trip.paymentMethod)}</p>
      {trip.status === 'CANCELLED' && trip.cancelReason && <p className="text-sm text-ink/70">دلیل: {trip.cancelReason}</p>}

      {trip.tripType === 'DELIVERY' && (
        <div className="grid gap-1 rounded-md border border-route/30 bg-route/5 p-3 text-sm">
          <p>
            <b>ارسال بسته</b> به {trip.recipientName ?? 'گیرنده'}
            {trip.recipientPhone ? <span className="ms-2 text-ink/60" dir="ltr">{trip.recipientPhone}</span> : null}
          </p>
          {trip.packageNote && <p className="text-ink/70">{trip.packageNote}</p>}
          {isActiveStatus(trip.status) || trip.status === 'COMPLETED' ? <p>{deliveryStateText(trip)}</p> : null}
          {trip.deliveryCode && (
            <p className="mt-1 rounded-md bg-white p-3 text-center">
              کد تحویل (اگر راننده با شما تماس گرفت، این را به او بگویید)
              <b className="block text-3xl tracking-[0.4em]" dir="ltr">{trip.deliveryCode}</b>
            </p>
          )}
          {trip.recipientToken && trip.status !== 'COMPLETED' && trip.status !== 'CANCELLED' && <ShareLink token={trip.recipientToken} />}
        </div>
      )}
      {TRACKED.includes(trip.status) && <DriverInfo trip={trip} />}
      {TRACKED.includes(trip.status) && <EtaCard tripId={trip.id} isDelivery={trip.tripType === 'DELIVERY'} />}
      {TRACKED.includes(trip.status) && <TripMapBox tripId={trip.id} status={trip.status} viewer="passenger" />}

      <div className="rounded-md bg-paper p-3 text-sm">
        <p>
          <span className="text-ink/60">از:</span> {trip.origin.title}
        </p>
        <p>
          <span className="text-ink/60">به:</span> {trip.destination.title}
        </p>
      </div>

      {done && trip.finalFare !== null ? (
        <div>
          <p className="text-sm text-ink/60">کرایهٔ نهایی</p>
          <p className="text-2xl font-bold">{formatToman(trip.finalFare)}</p>
          <p className="text-sm text-ink/60">
            {faNumber(Math.round((trip.actualDistanceMeters ?? 0) / 100) / 10)} کیلومتر، {faNumber(trip.actualDurationMinutes ?? 0)} دقیقه. برآورد اولیه: {formatToman(trip.estimatedFare)}
          </p>
          <ul className="mt-2 divide-y divide-ink/10 text-sm">
            {(trip.finalFareComponents ?? [])
              .filter((c) => c.amount !== 0)
              .map((c) => (
                <li key={c.code} className="flex justify-between py-1.5">
                  <span>{c.title}</span>
                  <span dir="ltr">{faNumber(c.amount)}</span>
                </li>
              ))}
          </ul>
        </div>
      ) : (
        <div>
          <p className="text-sm text-ink/60">کرایهٔ برآوردی</p>
          <p className="text-xl font-bold">{formatToman(trip.estimatedFare)}</p>
          {trip.routeNote && <p className="text-xs text-ink/60">{trip.routeNote}</p>}
        </div>
      )}

      {done && <RatingBox tripId={trip.id} title="به راننده امتیاز بدهید" />}

      {trip.events && trip.events.length > 0 && (
        <ol className="grid gap-1 border-t border-ink/10 pt-3 text-sm">
          {trip.events.map((e, i) => (
            <li key={i} className="flex justify-between gap-3">
              <span>{eventLabel(e.type)}</span>
              <span className="text-ink/60">{formatJalaliDateTime(e.at)}</span>
            </li>
          ))}
        </ol>
      )}

      {error && (
        <p role="alert" className="text-sm text-red-700">
          {error}
        </p>
      )}
      {passengerCanCancel(trip.status) && (
        <button type="button" onClick={cancel} disabled={busy} className="rounded-md border border-red-300 px-4 py-2 text-red-700 disabled:opacity-50">
          {busy ? '…' : 'لغو سفر'}
        </button>
      )}
      {!isActiveStatus(trip.status) && (
        <button type="button" onClick={onNew} className="rounded-md bg-route px-4 py-2 font-semibold text-white">
          سفر جدید
        </button>
      )}
    </section>
  );
}

export default function TripPanel() {
  const [trip, setTrip] = useState<Trip | null>(null);
  const [ready, setReady] = useState(false);
  const [history, setHistory] = useState<Trip[]>([]);
  const [booked, setBooked] = useState<Trip[]>([]);
  const [bookedNote, setBookedNote] = useState('');
  const [bookedTick, setBookedTick] = useState(0);
  const viewing = useRef<string | null>(null);
  const lastStatus = useRef<TripStatus | null>(null);

  const refresh = useCallback(async () => {
    if (viewing.current) {
      const r = await getTrip(viewing.current);
      if (r.data) setTrip(r.data);
    } else {
      const r = await myTrips(true, 1);
      if (r.data) {
        const t = r.data.items[0] ?? null;
        viewing.current = t?.id ?? null;
        setTrip(t);
      }
    }
    setReady(true);
  }, []);
  usePolling(refresh, 5000);

  const tripId = trip?.id;
  const tripStatus = trip?.status;
  useEffect(() => {
    if (!tripStatus) {
      lastStatus.current = null;
      return;
    }
    const msg = statusChangeMessage(lastStatus.current, tripStatus);
    lastStatus.current = tripStatus;
    if (msg) alertUser(msg);
  }, [tripId, tripStatus]);

  const idle = ready && trip === null;
  useEffect(() => {
    if (!idle) return;
    myTrips(false, 6).then((r) => r.data && setHistory(r.data.items.filter((t) => !isActiveStatus(t.status))));
  }, [idle]);
  useEffect(() => {
    if (!idle) return;
    myScheduledTrips().then((r) => r.data && setBooked(r.data.items));
  }, [idle, bookedTick]);

  async function dropBooking(id: string) {
    const r = await cancelTrip(id);
    setBookedNote(r.data ? 'رزرو لغو شد' : (r.message ?? 'لغو رزرو انجام نشد'));
    setBookedTick((n) => n + 1);
  }

  function show(t: Trip) {
    viewing.current = t.id;
    setTrip(t);
  }

  if (!ready) return <p>در حال بارگذاری…</p>;
  if (trip) return <TripCard trip={trip} onChanged={show} onNew={() => { viewing.current = null; setTrip(null); }} />;

  return (
    <div className="grid gap-4">
      {bookedNote && (
        <p role="status" className="rounded-md bg-paper p-3 text-sm">
          {bookedNote}
        </p>
      )}
      <RequestForm
        onCreated={show}
        onBooked={() => {
          setBookedNote('رزرو شما ثبت شد؛ کمی پیش از زمان رزرو برای یافتن راننده فعال می‌شود.');
          setBookedTick((n) => n + 1);
        }}
      />
      {booked.length > 0 && (
        <section className={card}>
          <h2 className="mb-2 font-semibold">رزروهای من</h2>
          <ul className="divide-y divide-ink/10 text-sm">
            {booked.map((t) => (
              <li key={t.id} className="flex items-center justify-between gap-3 py-2">
                <span>
                  {t.scheduledFor ? formatJalaliDateTime(t.scheduledFor) : ''}، {t.origin.title} ← {t.destination.title}
                </span>
                <button type="button" onClick={() => dropBooking(t.id)} className="shrink-0 rounded-md border border-red-300 px-3 py-1 text-red-700">
                  لغو
                </button>
              </li>
            ))}
          </ul>
        </section>
      )}
      {history.length > 0 && (
        <section className={card}>
          <h2 className="mb-2 font-semibold">سفرهای اخیر</h2>
          <ul className="divide-y divide-ink/10 text-sm">
            {history.map((t) => (
              <li key={t.id}>
                <button type="button" onClick={() => show(t)} className="flex w-full items-center justify-between gap-3 py-2 text-start">
                  <span>
                    {t.origin.title} ← {t.destination.title}
                  </span>
                  <span className="shrink-0 text-ink/60">{tripStatusLabel[t.status]}</span>
                </button>
              </li>
            ))}
          </ul>
        </section>
      )}
    </div>
  );
}
