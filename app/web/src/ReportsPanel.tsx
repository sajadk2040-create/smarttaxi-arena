import { useEffect, useState } from 'react';
import { getReport, type ReportSummary } from './api';
import { barHeights, lastDays, tehranTodayIso } from './financeUi';
import { formatJalali } from './jalali';
import { faNumber, formatToman } from './pricingUi';

const card = 'rounded-lg border border-ink/10 bg-white p-4';
const PRESETS = [
  { days: 7, label: '۷ روز' },
  { days: 30, label: '۳۰ روز' },
  { days: 90, label: '۹۰ روز' },
];

function Stat({ label, value }: { label: string; value: string }) {
  return (
    <div className="rounded-md bg-paper p-3">
      <p className="text-xs text-ink/60">{label}</p>
      <p className="font-bold">{value}</p>
    </div>
  );
}

export default function ReportsPanel() {
  const [days, setDays] = useState(7);
  const [data, setData] = useState<ReportSummary | null>(null);
  const [error, setError] = useState('');

  useEffect(() => {
    let alive = true;
    setData(null);
    setError('');
    const { from, to } = lastDays(tehranTodayIso(), days);
    getReport(from, to).then((r) => {
      if (!alive) return;
      if (r.data) setData(r.data);
      else setError(r.message ?? 'گزارش خوانده نشد');
    });
    return () => {
      alive = false;
    };
  }, [days]);

  const heights = data ? barHeights(data.daily.map((d) => d.revenue), 96) : [];
  const t = data?.totals;
  return (
    <section className="grid gap-4">
      <div className="flex items-center gap-2">
        <h2 className="me-auto font-semibold">گزارش سفرها</h2>
        {PRESETS.map((p) => (
          <button
            key={p.days}
            type="button"
            onClick={() => setDays(p.days)}
            aria-pressed={days === p.days}
            className={`rounded-md border px-3 py-1.5 text-sm ${days === p.days ? 'border-route bg-route/10 font-bold text-route' : 'border-ink/20'}`}
          >
            {p.label}
          </button>
        ))}
      </div>
      {error && (
        <p role="alert" className="text-sm text-red-700">
          {error}
        </p>
      )}
      {!data && !error && <p>در حال بارگذاری…</p>}
      {data && t && (
        <>
          <p className="text-xs text-ink/60">
            از {formatJalali(data.range.from)} تا {formatJalali(data.range.to)} · سفرها بر اساس روز درخواست شمرده می‌شوند.
          </p>
          <div className="grid grid-cols-2 gap-2 sm:grid-cols-4">
            <Stat label="درخواست‌ها" value={faNumber(t.requested)} />
            <Stat label="پایان‌یافته" value={`${faNumber(t.completed)} (${faNumber(t.completionRate)}٪)`} />
            <Stat label="لغوشده" value={faNumber(t.cancelled)} />
            <Stat label="درآمد کرایه" value={formatToman(t.revenue)} />
            <Stat label="کمیسیون شرکت" value={formatToman(t.commission)} />
            <Stat label="میانگین کرایه" value={formatToman(t.averageFare)} />
            <Stat label="میانگین مسافت" value={`${faNumber(Math.round(t.averageDistanceMeters / 100) / 10)} کیلومتر`} />
            <Stat label="میانگین انتظار تا پذیرش" value={`${faNumber(t.averageWaitMinutes)} دقیقه`} />
          </div>
          <p className="text-sm">
            پرداخت نقدی: <b>{faNumber(t.cashTrips)}</b> · از کیف پول: <b>{faNumber(t.walletTrips)}</b>
          </p>

          <div className={card}>
            <h3 className="mb-2 font-semibold">درآمد روزانه</h3>
            <div className="flex h-28 items-end gap-1 overflow-x-auto" role="img" aria-label="نمودار درآمد روزانه">
              {data.daily.map((d, i) => (
                <div key={d.date} className="flex min-w-3 flex-1 flex-col items-center justify-end" title={`${formatJalali(d.date)}: ${formatToman(d.revenue)}، ${d.completed} سفر`}>
                  <div className="w-full rounded-t bg-route" style={{ height: heights[i] }} />
                </div>
              ))}
            </div>
            <div className="mt-1 flex justify-between text-xs text-ink/50">
              <span>{formatJalali(data.daily[0].date)}</span>
              <span>{formatJalali(data.daily[data.daily.length - 1].date)}</span>
            </div>
          </div>

          <div className={card}>
            <h3 className="mb-2 font-semibold">رانندگان برتر</h3>
            {data.topDrivers.length === 0 && <p className="text-sm text-ink/60">در این بازه سفر پایان‌یافته‌ای نیست.</p>}
            <ul className="divide-y divide-ink/10 text-sm">
              {data.topDrivers.map((d) => (
                <li key={d.driverId} className="flex items-center justify-between gap-3 py-2">
                  <span>
                    <b>{d.fullName}</b> {d.ratingAverage !== null && <span className="text-ink/60">★ {faNumber(d.ratingAverage)}</span>}
                  </span>
                  <span className="text-ink/70">
                    {faNumber(d.trips)} سفر · {formatToman(d.revenue)}
                  </span>
                </li>
              ))}
            </ul>
          </div>
        </>
      )}
    </section>
  );
}
