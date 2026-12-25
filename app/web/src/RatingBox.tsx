import { useEffect, useState } from 'react';
import { getMyRating, rateTrip, type MyRating } from './api';
import { starsText } from './documentUi';

/** Rate the other side of a finished trip, once. Shows your rating afterwards. */
export default function RatingBox({ tripId, title }: { tripId: string; title: string }) {
  const [info, setInfo] = useState<MyRating | null>(null);
  const [stars, setStars] = useState(0);
  const [comment, setComment] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');

  useEffect(() => {
    getMyRating(tripId).then((r) => r.data && setInfo(r.data));
  }, [tripId]);

  async function submit() {
    setBusy(true);
    setError('');
    const r = await rateTrip(tripId, stars, comment);
    setBusy(false);
    if (r.data) setInfo({ role: info?.role ?? 'PASSENGER', canRate: false, mine: { stars: r.data.stars, comment: r.data.comment } });
    else setError(r.message ?? 'ثبت امتیاز انجام نشد');
  }

  if (!info) return null;
  if (info.mine) {
    return (
      <p className="text-sm">
        امتیاز شما: <span className="text-signal">{starsText(info.mine.stars)}</span> {info.mine.comment}
      </p>
    );
  }
  if (!info.canRate) return null;
  return (
    <div className="grid gap-2 rounded-md border border-ink/10 p-3">
      <p className="text-sm font-semibold">{title}</p>
      <div role="radiogroup" aria-label="امتیاز" className="flex gap-1 text-2xl">
        {[1, 2, 3, 4, 5].map((n) => (
          <button
            key={n}
            type="button"
            role="radio"
            aria-checked={stars === n}
            aria-label={`${n} از ۵`}
            onClick={() => setStars(n)}
            className={n <= stars ? 'text-signal' : 'text-ink/30'}
          >
            ★
          </button>
        ))}
      </div>
      <input
        className="w-full rounded-md border border-ink/20 bg-white px-3 py-2 text-sm"
        placeholder="نظر (اختیاری)"
        maxLength={300}
        value={comment}
        onChange={(e) => setComment(e.target.value)}
      />
      {error && (
        <p role="alert" className="text-sm text-red-700">
          {error}
        </p>
      )}
      <button type="button" onClick={submit} disabled={busy || stars === 0} className="rounded-md bg-route px-4 py-2 font-semibold text-white disabled:opacity-50">
        {busy ? '…' : 'ثبت امتیاز'}
      </button>
    </div>
  );
}
