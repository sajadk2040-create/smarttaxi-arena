import { useState } from 'react';
import type { Trip } from './api';
import HoldButton from './HoldButton';
import { offerFraction } from './offerUi';
import { faNumber, formatToman } from './pricingUi';
import TripMapBox from './TripMapBox';
import { distanceText } from './tripMapUi';
import { formatCountdown, geoLink, secondsLeft } from './tripUi';

const PAYMENT: Record<string, string> = { CASH: 'نقدی', ONLINE: 'آنلاین (کیف پول)' };

const dot = (color: string) => <span aria-hidden className="mt-2 inline-block h-3 w-3 shrink-0 rounded-full border-2 border-white shadow" style={{ background: color, boxShadow: '0 0 0 1px rgba(0,0,0,.3)' }} />;

/** What a driver decides on: the price, then where from and where to, large and plain. */
export function TripHeadline({ trip }: { trip: Trip }) {
  return (
    <div className="grid gap-2">
      <p className="text-4xl font-extrabold leading-tight">{formatToman(trip.estimatedFare)}</p>
      <p className="text-sm text-ink/60">
        {faNumber(Math.round(trip.estimatedDistanceMeters / 100) / 10)} کیلومتر · حدود {faNumber(trip.estimatedDurationMinutes)} دقیقه
      </p>
      <p className="flex items-start gap-2 text-xl font-semibold">
        {dot('#16a34a')}
        <span>{trip.origin.title}</span>
      </p>
      <p className="flex items-start gap-2 text-xl font-semibold">
        {dot('#dc2626')}
        <span>{trip.destination.title}</span>
      </p>
    </div>
  );
}

/** The passenger, the payment and the price made up: for a driver who wants to know more before deciding. */
export function TripDetails({ trip }: { trip: Trip }) {
  const p = trip.passenger;
  return (
    <div className="grid gap-2 rounded-md bg-paper p-3 text-sm">
      <p>
        <span className="text-ink/60">مسافر:</span> <b>{p?.fullName ?? 'نامشخص'}</b>
        {p && p.ratingCount > 0 && p.ratingAverage !== null && (
          <span className="ms-2 text-ink/60">
            ★ {faNumber(p.ratingAverage)} ({faNumber(p.ratingCount)} نظر)
          </span>
        )}
      </p>
      <p>
        <span className="text-ink/60">پرداخت:</span> {PAYMENT[trip.paymentMethod] ?? trip.paymentMethod}
      </p>
      {trip.tripType === 'DELIVERY' && (
        <p>
          <span className="text-ink/60">نوع:</span> <b>ارسال بسته</b>
          {trip.recipientName && <span> به {trip.recipientName}</span>}
          {trip.packageNote && <span className="text-ink/70"> — {trip.packageNote}</span>}
        </p>
      )}
      {trip.passengerNote && (
        <p>
          <span className="text-ink/60">توضیح مسافر:</span> {trip.passengerNote}
        </p>
      )}
      {trip.fareComponents && trip.fareComponents.length > 0 && (
        <ul className="grid gap-1">
          {trip.fareComponents.map((c) => (
            <li key={c.code} className="flex justify-between gap-3">
              <span className="text-ink/70">{c.title}</span>
              <span>{formatToman(c.amount)}</span>
            </li>
          ))}
        </ul>
      )}
      <p className="flex flex-wrap gap-x-4 gap-y-1">
        <a className="text-route underline" href={geoLink(trip.origin.lat, trip.origin.lng)}>
          مبدأ در نقشهٔ گوشی
        </a>
        <a className="text-route underline" href={geoLink(trip.destination.lat, trip.destination.lng)}>
          مقصد در نقشهٔ گوشی
        </a>
      </p>
    </div>
  );
}

/**
 * A trip offered to the driver: the price and the two ends large, how far the pickup is, a big map (only while the card is in view),
 * a Details button, and the accept button that is also the clock. Used for a trip offered to several drivers (accepting = taking it first)
 * and for one a manager assigned (accepting = answering).
 */
export default function OfferCard({
  trip, offeredAt, expiresAt, distanceMeters = null, now, busy, active = true, onAccept, onReject, rejectLabel = 'رد پیشنهاد',
}: {
  trip: Trip;
  offeredAt: string | null | undefined;
  expiresAt: string | null | undefined;
  distanceMeters?: number | null;
  now: number;
  busy: boolean;
  active?: boolean;
  onAccept: () => void;
  onReject: () => void;
  rejectLabel?: string;
}) {
  const [details, setDetails] = useState(false);
  const left = secondsLeft(expiresAt, now);
  const fraction = offerFraction(expiresAt, offeredAt, now);
  return (
    <div className="grid gap-4 rounded-lg border border-ink/10 bg-white p-4" aria-live="polite">
      <div className="flex items-center justify-between gap-2">
        <h2 className="font-semibold">پیشنهاد سفر</h2>
        <span className="rounded-full bg-signal/20 px-3 py-1 text-sm font-bold" dir="ltr">
          {formatCountdown(left)}
        </span>
      </div>
      <TripHeadline trip={trip} />
      {distanceMeters !== null && (
        <p className="rounded-md bg-paper px-3 py-2 text-sm">
          فاصلهٔ شما تا مبدأ: <b>{distanceText(distanceMeters)}</b>
        </p>
      )}
      {active ? (
        <TripMapBox tripId={trip.id} status={trip.status} viewer="driver" tall />
      ) : (
        <div className="grid h-80 place-items-center rounded-md bg-paper text-sm text-ink/50">نقشهٔ این سفر وقتی کارت وسط قرار بگیرد باز می‌شود</div>
      )}
      <button type="button" onClick={() => setDetails((v) => !v)} aria-expanded={details} className="rounded-md border border-ink/20 px-4 py-2 text-sm">
        {details ? 'بستن جزئیات' : 'جزئیات سفر و مسافر'}
      </button>
      {details && <TripDetails trip={trip} />}
      <HoldButton fraction={fraction} label="پذیرش سفر" onConfirm={onAccept} disabled={busy || left === 0} />
      <button type="button" onClick={onReject} disabled={busy} className="rounded-md border border-ink/20 px-4 py-2 text-sm disabled:opacity-50">
        {rejectLabel}
      </button>
    </div>
  );
}
