import { lazy, Suspense, useState } from 'react';
import { getPublicTrack, type PublicTrack } from './api';
import { faNumber } from './pricingUi';
import { etaText, trackHeadline, vehicleText } from './trackUi';
import { usePolling } from './usePolling';

const TrackMap = lazy(() => import('./TrackMap'));

/**
 * The page of the recipient of a delivery, opened from a link: no login and no app. It shows where the parcel is and,
 * when the driver arrives, the delivery code to say to the driver. It looks every 15 seconds for news.
 */
export default function TrackPage({ token }: { token: string }) {
  const [v, setV] = useState<PublicTrack | null>(null);
  const [error, setError] = useState('');
  const [loaded, setLoaded] = useState(false);

  usePolling(async () => {
    const r = await getPublicTrack(token);
    setLoaded(true);
    if (r.data) {
      setV(r.data);
      setError('');
    } else {
      setError(r.message ?? 'پیگیری انجام نشد');
    }
  }, 15000);

  return (
    <main className="mx-auto grid min-h-screen max-w-lg content-start gap-4 p-4">
      <h1 className="text-xl font-bold">پیگیری بسته</h1>
      {!loaded && <p className="text-ink/60">در حال بارگذاری…</p>}
      {loaded && !v && (
        <p role="alert" className="rounded-lg border border-red-200 bg-red-50 p-4 text-red-800">
          {error}
        </p>
      )}
      {v && (
        <>
          <section className="grid gap-2 rounded-lg border border-ink/10 bg-white p-4">
            <p className="text-2xl font-extrabold leading-snug">{trackHeadline(v)}</p>
            <p className="text-ink/70">
              بسته از طرف <b>{v.senderFirstName}</b>
              {v.recipientName ? <> برای <b>{v.recipientName}</b></> : null}
            </p>
            {etaText(v.etaMinutes, v.etaApproximate) && <p className="text-lg font-semibold text-route">{etaText(v.etaMinutes, v.etaApproximate)}</p>}
            {(v.stopsBefore ?? 0) > 0 && !v.deliveredAt && <p className="text-sm text-ink/60">راننده پیش از رسیدن به شما {faNumber(v.stopsBefore ?? 0)} توقف دیگر دارد.</p>}
            {v.driver && (
              <p className="text-sm text-ink/70">
                راننده: <b>{v.driver.firstName}</b>
                {vehicleText(v.driver.vehicle) && <span> — {vehicleText(v.driver.vehicle)}</span>}
              </p>
            )}
            <p className="text-sm text-ink/60">مقصد: {v.destination.title}</p>
          </section>

          {v.deliveryCode && (
            <section className="grid gap-2 rounded-lg border-2 border-route bg-route/5 p-5 text-center" aria-live="assertive">
              <p className="font-semibold">کد تحویل شما</p>
              <p className="text-6xl font-extrabold tracking-[0.3em]" dir="ltr" aria-label={`کد ${v.deliveryCode}`}>
                {v.deliveryCode.split('').map((c) => faNumber(Number(c))).join('')}
              </p>
              <p className="text-sm text-ink/70">پس از گرفتن بسته، این کد را به راننده بگویید. تا بسته را تحویل نگرفته‌اید کد را به کسی ندهید.</p>
            </section>
          )}

          {v.driverLocation && !v.deliveredAt && !v.cancelled && (
            <Suspense fallback={<p className="text-sm text-ink/60">در حال بارگذاری نقشه…</p>}>
              <TrackMap destination={v.destination} driver={v.driverLocation} />
            </Suspense>
          )}
          <p className="text-center text-xs text-ink/50">این صفحه خودکار تازه می‌شود.</p>
        </>
      )}
    </main>
  );
}
