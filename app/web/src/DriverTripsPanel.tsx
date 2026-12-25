import { useCallback, useEffect, useRef, useState } from 'react';
import {
  acceptTrip, arriveDestination, arriveTrip, claimTrip, completeTrip, declineTrip, deliverTrip, getAvailability, getCurrentTrip, getMyPlan, listMyOffers, rejectTrip, sendLocation, setOnline, startTrip,
  getDriverStats, type ApiResult, type Availability, type DriverOffer, type DriverStats, type PlanStop, type Trip,
} from './api';
import { alertUser, askNotificationPermission, beep, vibrate } from './notify';
import { faNumber, formatToman, parseDecimal } from './pricingUi';
import Carousel from './Carousel';
import DeliveryStep from './DeliveryStep';
import OfferCard, { TripDetails, TripHeadline } from './OfferCard';
import RatingBox from './RatingBox';
import RoundPlan from './RoundPlan';
import SchedulePanel from './SchedulePanel';
import TripMapBox from './TripMapBox';
import { driverIssueLabel, driverNextStep, driverStepLabel } from './tripUi';
import { usePolling } from './usePolling';
import { useWakeLock } from './usePwa';

const card = 'rounded-lg border border-ink/10 bg-white p-4';

const input = 'w-full rounded-md border border-ink/20 bg-white px-3 py-2 focus-visible:outline-2 focus-visible:outline-route';
type Gps = 'idle' | 'active' | 'denied' | 'unsupported' | 'insecure';
const gpsText: Record<Gps, string> = {
  idle: '',
  active: 'موقعیت شما برای مسافر و ثبت مسیر سفر ارسال می‌شود.',
  denied: 'دسترسی به موقعیت مکانی رد شده است؛ مسافت سفر را باید دستی وارد کنید.',
  unsupported: 'این دستگاه موقعیت‌یابی ندارد؛ مسافت سفر را باید دستی وارد کنید.',
  insecure: 'موقعیت‌یابی فقط روی اتصال امن (https) یا localhost کار می‌کند؛ مسافت سفر را باید دستی وارد کنید.',
};
const primary = 'rounded-md bg-route px-4 py-2 font-semibold text-white disabled:opacity-50';

export default function DriverTripsPanel() {
  const [avail, setAvail] = useState<Availability | null>(null);
  const [trip, setTrip] = useState<Trip | null>(null);
  const [done, setDone] = useState<Trip | null>(null);
  const [now, setNow] = useState(Date.now());
  const [km, setKm] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const [gps, setGps] = useState<Gps>('idle');
  const [stats, setStats] = useState<DriverStats | null>(null);
  const [offers, setOffers] = useState<DriverOffer[]>([]);
  const [stops, setStops] = useState<PlanStop[]>([]);
  const [more, setMore] = useState(false);
  const lastSent = useRef(0);

  const refresh = useCallback(async () => {
    const [a, c, o, pl] = await Promise.all([getAvailability(), getCurrentTrip(), listMyOffers(), getMyPlan()]);
    if (a.data) setAvail(a.data);
    if (c.data) setTrip(c.data.trip);
    if (o.data) setOffers(o.data.items);
    if (pl.data) setStops(pl.data.stops);
  }, []);
  usePolling(refresh, 4000);

  const finished = done?.id;
  useEffect(() => {
    getDriverStats().then((r) => r.data && setStats(r.data));
  }, [finished]);

  useEffect(() => {
    const t = setInterval(() => setNow(Date.now()), 1000);
    return () => clearInterval(t);
  }, []);

  // while online, send the position every few seconds; the server adds it to the trip's track during a trip
  const online = avail?.isOnline ?? false;
  const wake = useWakeLock(online);
  useEffect(() => {
    if (!online) {
      setGps('idle');
      return;
    }
    if (!('geolocation' in navigator)) {
      setGps('unsupported');
      return;
    }
    if (!window.isSecureContext) {
      setGps('insecure');
      return;
    }
    const id = navigator.geolocation.watchPosition(
      (pos) => {
        setGps('active');
        const t = Date.now();
        if (t - lastSent.current < 6000) return;
        lastSent.current = t;
        sendLocation({ lat: pos.coords.latitude, lng: pos.coords.longitude, accuracyMeters: pos.coords.accuracy });
      },
      (err) => setGps(err.code === err.PERMISSION_DENIED ? 'denied' : 'idle'),
      { enableHighAccuracy: true, maximumAge: 5000, timeout: 20000 },
    );
    return () => navigator.geolocation.clearWatch(id);
  }, [online]);

  async function run<T>(fn: () => Promise<ApiResult<T>>, after?: (data: T) => void) {
    setBusy(true);
    setError('');
    const res = await fn();
    setBusy(false);
    if (res.ok && res.data !== null) after?.(res.data);
    else if (!res.ok) setError(res.message ?? 'انجام نشد');
    await refresh();
  }

  const toggleOnline = () => {
    if (!avail?.isOnline) void askNotificationPermission();
    return run(() => setOnline(!avail?.isOnline));
  };

  // a new offer: sound, vibration, notification and a flashing tab title until the driver answers
  const offerId = trip?.status === 'ASSIGNED' ? trip.id : null;
  useEffect(() => {
    if (!offerId) return;
    const original = document.title;
    document.title = '🔔 پیشنهاد سفر جدید';
    alertUser('پیشنهاد سفر جدید', 'برای پذیرش یا رد وارد برنامه شوید');
    const timer = setInterval(() => {
      beep();
      vibrate();
    }, 6000);
    return () => {
      clearInterval(timer);
      document.title = original;
    };
  }, [offerId]);
  const reject = (t: Trip) => run(() => rejectTrip(t.id), () => setTrip(null));
  const accept = (t: Trip) => run(() => acceptTrip(t.id), (x) => setTrip(x));

  // trips offered to several drivers at once: the first to take one gets it
  const claim = (o: DriverOffer) =>
    run(() => claimTrip(o.trip.id), (x) => {
      setTrip(x);
      setOffers([]);
    });
  const decline = (o: DriverOffer) => run(() => declineTrip(o.trip.id), () => setOffers((os) => os.filter((x) => x.trip.id !== o.trip.id)));
  const seenOffers = useRef<Set<string>>(new Set());
  const poolOpen = !trip && offers.length > 0;
  useEffect(() => {
    // a trip that was not there before: sound, vibration and a notification; the tab title flashes while any is waiting
    const fresh = offers.filter((o) => !seenOffers.current.has(o.trip.id));
    fresh.forEach((o) => seenOffers.current.add(o.trip.id));
    if (poolOpen && fresh.length > 0) {
      alertUser('سفر جدید نزدیک شما', 'برای گرفتن سفر وارد برنامه شوید');
      beep();
      vibrate();
    }
  }, [offers, poolOpen]);
  useEffect(() => {
    if (!poolOpen) return;
    const original = document.title;
    document.title = '🔔 سفر جدید نزدیک شما';
    const timer = setInterval(() => {
      beep();
      vibrate();
    }, 8000);
    return () => {
      clearInterval(timer);
      document.title = original;
    };
  }, [poolOpen]);

  // delivery: ask for the code to be sent to the recipient, then enter what the recipient says
  const arriveDest = (t: Trip) => run(() => arriveDestination(t.id), (x) => setTrip(x));
  const deliver = (t: Trip, code: string) =>
    run(() => deliverTrip(t.id, code), (x) => {
      setDone(x);
      setTrip(null);
    });

  function step(t: Trip) {
    const next = driverNextStep(t.status);
    if (next === 'arrive') return run(() => arriveTrip(t.id), (x) => setTrip(x));
    if (next === 'start') return run(() => startTrip(t.id), (x) => setTrip(x));
    if (next === 'complete') {
      const value = km.trim() === '' ? undefined : parseDecimal(km);
      if (value === null || (value !== undefined && value < 0)) {
        setError('مسافت واقعی را به کیلومتر درست وارد کنید');
        return;
      }
      return run(() => completeTrip(t.id, value === undefined ? undefined : Math.round(value * 1000)), (x) => {
        setDone(x);
        setTrip(null);
      });
    }
  }

  return (
    <section className="grid gap-4">
      <div className={`flex items-center justify-between gap-3 ${card}`}>
        <div>
          <p className="font-semibold">{avail?.isOnline ? 'آنلاین هستید' : 'آفلاین هستید'}</p>
          {avail && !avail.isOnline && !avail.canGoOnline && (
            <p className="text-sm text-red-700">{avail.issue ? (driverIssueLabel[avail.issue] ?? avail.issue) : ''}</p>
          )}
          {avail?.isOnline && avail.hasActiveTrip && <p className="text-sm text-ink/60">تا پایان سفر نمی‌توانید آفلاین شوید.</p>}
          {avail?.debt && avail.debt.level !== 'NONE' && avail.debt.limit !== null && (
            <p className="text-sm text-red-700">
              {avail.debt.level === 'BLOCKED' ? 'سفر جدید دریافت نمی‌کنید: ' : 'هشدار: '}بدهی کمیسیون {formatToman(avail.debt.debt)} از سقف {formatToman(avail.debt.limit)}
            </p>
          )}
          {avail?.isOnline && gps === 'active' && !more && <p className="text-sm text-route">موقعیت شما ارسال می‌شود.</p>}
          {avail?.isOnline && gps !== 'idle' && gps !== 'active' && <p className="text-sm text-red-700">{gpsText[gps]}</p>}
          {avail?.isOnline && wake === 'unsupported' && (
            <p className="text-sm text-red-700">این مرورگر قفل روشن‌ماندن صفحه ندارد؛ صفحه را روشن نگه دارید تا موقعیت و اعلان‌ها قطع نشود.</p>
          )}
        </div>
        <button
          type="button"
          onClick={toggleOnline}
          disabled={busy || !avail || (!avail.isOnline && !avail.canGoOnline) || (avail.isOnline && avail.hasActiveTrip)}
          className={primary}
        >
          {avail?.isOnline ? 'آفلاین شو' : 'آنلاین شو'}
        </button>
      </div>

      <button type="button" onClick={() => setMore((v) => !v)} aria-expanded={more} className="justify-self-start text-sm text-route underline">
        {more ? 'بستن وضعیت' : 'وضعیت و امتیاز من'}
      </button>
      {more && (
        <div className={`grid gap-2 text-sm ${card}`}>
          {avail?.isOnline && gps === 'active' && <p className="text-route">{gpsText.active}</p>}
          {avail?.isOnline && wake === 'on' && <p className="text-ink/70">تا وقتی آنلاین هستید، صفحه روشن می‌ماند.</p>}
          {stats && (
            <p>
              {stats.ratingAverage !== null ? <>امتیاز شما: <b>★ {faNumber(stats.ratingAverage)}</b> ({faNumber(stats.ratingCount)} نظر)</> : 'هنوز امتیازی ندارید'} · سفرهای پایان‌یافته: {faNumber(stats.tripsCompleted)}
            </p>
          )}
        </div>
      )}

      {error && (
        <p role="alert" className="text-sm text-red-700">
          {error}
        </p>
      )}

      {trip?.status === 'ASSIGNED' && (
        <OfferCard trip={trip} offeredAt={trip.assignedAt} expiresAt={trip.offerExpiresAt} now={now} busy={busy} onAccept={() => accept(trip)} onReject={() => reject(trip)} />
      )}

      {!trip && avail?.isOnline && offers.length > 0 && (
        <Carousel
          items={offers}
          keyOf={(o) => o.trip.id}
          render={(o, active) => (
            <OfferCard
              trip={o.trip}
              offeredAt={o.offer.offeredAt}
              expiresAt={o.offer.expiresAt}
              distanceMeters={o.distanceToOriginMeters}
              now={now}
              busy={busy}
              active={active}
              onAccept={() => claim(o)}
              onReject={() => decline(o)}
              rejectLabel="این سفر را نمی‌خواهم"
            />
          )}
        />
      )}
      {!trip && !done && avail?.isOnline && offers.length === 0 && <p className="text-center text-sm text-ink/60">در انتظار سفر جدید نزدیک شما…</p>}

      {trip && trip.status !== 'ASSIGNED' && <RoundPlan stops={stops} />}

      {trip && driverNextStep(trip.status) && (
        <div className={`grid gap-4 ${card}`}>
          <h2 className="font-semibold">سفر {trip.code}</h2>
          <TripHeadline trip={trip} />
          <TripMapBox tripId={trip.id} status={trip.status} viewer="driver" tall />
          {trip.tripType === 'DELIVERY' && trip.status === 'ON_TRIP' ? (
            <DeliveryStep trip={trip} busy={busy} onArrive={() => arriveDest(trip)} onDeliver={(code) => deliver(trip, code)} />
          ) : (
            <>
              {trip.status === 'ON_TRIP' && (
                <label className="grid gap-1 text-sm">
                  مسافت واقعی (کیلومتر)، فقط اگر موقعیت‌یابی کار نمی‌کند
                  <input className={input} inputMode="decimal" value={km} onChange={(e) => setKm(e.target.value)} placeholder={gps === 'active' ? 'خودکار از مسیر GPS' : ''} />
                </label>
              )}
              <button type="button" onClick={() => step(trip)} disabled={busy} className={`${primary} h-16 text-xl`}>
                {busy ? '…' : driverStepLabel[driverNextStep(trip.status)!]}
              </button>
            </>
          )}
          <details className="text-sm">
            <summary className="cursor-pointer text-route">جزئیات سفر و مسافر</summary>
            <div className="mt-2">
              <TripDetails trip={trip} />
            </div>
          </details>
        </div>
      )}

      {!trip && done && (
        <div className={`grid gap-1 ${card}`}>
          <p className="text-sm text-ink/60">آخرین سفر پایان یافت</p>
          <p className="text-2xl font-bold">{done.finalFare !== null ? formatToman(done.finalFare) : ''}</p>
          <p className="text-sm text-ink/60">
            {faNumber(Math.round((done.actualDistanceMeters ?? 0) / 100) / 10)} کیلومتر ({done.distanceSource === 'GPS' ? 'از مسیر GPS' : 'اعلام‌شده توسط شما'})، {faNumber(done.actualDurationMinutes ?? 0)} دقیقه. دریافت نقدی از مسافر.
          </p>
          <RatingBox tripId={done.id} title="به مسافر امتیاز بدهید" />
        </div>
      )}

      {!trip && avail?.isOnline && <p className="text-sm text-ink/70">منتظر پیشنهاد سفر هستید…</p>}

      <details className={card}>
        <summary className="cursor-pointer font-semibold">برنامهٔ کاری و ساعت‌های فعالیت</summary>
        <div className="mt-3">
          <SchedulePanel />
        </div>
      </details>
    </section>
  );
}
