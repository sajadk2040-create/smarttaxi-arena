import { useState } from 'react';
import type { Trip } from './api';
import { parseDeliveryCode } from './tripUi';

/**
 * The end of a delivery for the driver: at the destination, ask for the code to be sent to the recipient, then type the code the recipient says.
 * Only the right code ends the trip, so the sender is told that the delivery succeeded.
 */
export default function DeliveryStep({
  trip, busy, onArrive, onDeliver,
}: {
  trip: Trip;
  busy: boolean;
  onArrive: () => void;
  onDeliver: (code: string) => void;
}) {
  const [text, setText] = useState('');
  const code = parseDeliveryCode(text);
  const who = trip.recipientName ?? 'گیرنده';
  const senderPhone = trip.passenger?.mobile;
  const callSender = senderPhone ? (
    <p className="rounded-md bg-paper p-3 text-sm">
      اگر {who} گوشی هوشمند ندارد و پیامک یا پیوند را نمی‌بیند، با فرستنده ({trip.passenger?.fullName ?? 'فرستنده'}) تماس بگیرید و کد را از او بگیرید:{' '}
      <a className="font-semibold text-route underline" href={`tel:${senderPhone}`} dir="ltr">
        {senderPhone}
      </a>
    </p>
  ) : null;

  if (!trip.deliveryArrivedAt) {
    return (
      <div className="grid gap-3">
        {trip.recipientPhone && (
          <p className="text-sm">
            گیرنده: <b>{who}</b>{' '}
            <a className="text-route underline" href={`tel:${trip.recipientPhone}`} dir="ltr">
              {trip.recipientPhone}
            </a>
          </p>
        )}
        <button type="button" onClick={onArrive} disabled={busy} className="h-16 rounded-md bg-route px-4 py-2 text-xl font-semibold text-white disabled:opacity-50">
          {busy ? '…' : 'رسیدم به مقصد؛ ارسال کد به گیرنده'}
        </button>
        <p className="text-xs text-ink/60">با زدن این دکمه یک کد ۵ رقمی برای {who} پیامک و روی صفحهٔ پیگیری او نشان داده می‌شود.</p>
        {callSender}
      </div>
    );
  }
  return (
    <div className="grid gap-3">
      <p className="rounded-md bg-paper p-3 text-sm">
        کد ۵ رقمی برای <b>{who}</b> فرستاده شد. بسته را تحویل بدهید و کد را از او بگیرید.
        {trip.recipientPhone && (
          <>
            {' '}
            <a className="text-route underline" href={`tel:${trip.recipientPhone}`} dir="ltr">
              {trip.recipientPhone}
            </a>
          </>
        )}
      </p>
      <label className="grid gap-1 text-sm">
        کد تحویل از گیرنده
        <input
          className="w-full rounded-md border border-ink/20 bg-white px-3 py-3 text-center text-3xl tracking-[0.5em] focus-visible:outline-2 focus-visible:outline-route"
          dir="ltr"
          inputMode="numeric"
          autoComplete="one-time-code"
          maxLength={9}
          value={text}
          onChange={(e) => setText(e.target.value)}
          aria-label="کد تحویل"
        />
      </label>
      <button type="button" onClick={() => code && onDeliver(code)} disabled={busy || !code} className="h-16 rounded-md bg-route px-4 py-2 text-xl font-semibold text-white disabled:opacity-50">
        {busy ? '…' : 'تأیید تحویل بسته'}
      </button>
      {callSender}
      <button type="button" onClick={onArrive} disabled={busy} className="justify-self-start text-sm text-route underline disabled:opacity-50">
        پیامک نرسید؛ ارسال دوبارهٔ کد
      </button>
    </div>
  );
}
