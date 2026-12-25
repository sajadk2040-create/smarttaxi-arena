import { useEffect, useState } from 'react';
import { getSchedule, saveSchedule } from './api';
import { daysFromSlots, emptyDays, slotsFromDays, WEEKDAYS, type Days } from './scheduleUi';

const input = 'rounded-md border border-ink/20 bg-white px-2 py-1.5 focus-visible:outline-2 focus-visible:outline-route';

export default function SchedulePanel() {
  const [days, setDays] = useState<Days | null>(null);
  const [maxHours, setMaxHours] = useState(12);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const [saved, setSaved] = useState(false);

  useEffect(() => {
    getSchedule().then((r) => {
      if (r.data) {
        setDays(daysFromSlots(r.data.slots));
        setMaxHours(r.data.maxOnlineHours);
      }
    });
  }, []);

  if (!days) return null;

  const edit = (fn: (d: Days) => void) => {
    const next = days.map((rows) => rows.map((r) => ({ ...r })));
    fn(next);
    setDays(next);
    setSaved(false);
  };

  async function save() {
    const { slots, error: bad } = slotsFromDays(days!);
    if (bad) {
      setError(bad);
      return;
    }
    setBusy(true);
    setError('');
    const r = await saveSchedule(slots);
    setBusy(false);
    if (r.data) setSaved(true);
    else setError(r.message ?? 'ذخیره انجام نشد');
  }

  return (
    <details className="rounded-lg border border-ink/10 bg-white p-4">
      <summary className="cursor-pointer font-semibold">ساعت کاری من</summary>
      <div className="mt-3 grid gap-3">
        <p className="text-sm text-ink/70">
          اگر برای روزی بازه‌ای تعریف کنید، فقط در همان ساعت‌ها می‌توانید آنلاین شوید و پس از پایان بازه (در صورت نداشتن سفر در جریان) خودکار آفلاین می‌شوید. اگر هیچ بازه‌ای نگذارید، محدودیتی نیست. برای شیفت شبانه، بازهٔ پایان روز (تا ۰۰:۰۰) و بازهٔ شروع روز بعد را جدا بگذارید. هر بار آنلاین‌ماندن حداکثر {maxHours} ساعت است. ساعت‌ها به وقت تهران است.
        </p>
        {WEEKDAYS.map((name, wd) => (
          <div key={name} className="grid gap-2 border-t border-ink/10 pt-2">
            <div className="flex items-center justify-between">
              <span className="font-medium">{name}</span>
              <button
                type="button"
                className="text-sm text-route underline"
                onClick={() => edit((d) => d[wd].push({ start: '08:00', end: '16:00' }))}
              >
                افزودن بازه
              </button>
            </div>
            {days[wd].length === 0 && <p className="text-sm text-ink/50">بدون محدودیت</p>}
            {days[wd].map((row, i) => (
              <div key={i} className="flex flex-wrap items-center gap-2 text-sm">
                <label className="flex items-center gap-1">
                  از
                  <input type="time" className={input} value={row.start} onChange={(e) => edit((d) => (d[wd][i].start = e.target.value))} />
                </label>
                <label className="flex items-center gap-1">
                  تا
                  <input type="time" className={input} value={row.end} onChange={(e) => edit((d) => (d[wd][i].end = e.target.value))} />
                </label>
                <button type="button" className="text-red-700 underline" onClick={() => edit((d) => d[wd].splice(i, 1))}>
                  حذف
                </button>
              </div>
            ))}
          </div>
        ))}
        {error && (
          <p role="alert" className="text-sm text-red-700">
            {error}
          </p>
        )}
        {saved && <p className="text-sm text-route">ذخیره شد.</p>}
        <div className="flex gap-2">
          <button type="button" onClick={save} disabled={busy} className="rounded-md bg-route px-4 py-2 font-semibold text-white disabled:opacity-50">
            {busy ? '…' : 'ذخیرهٔ ساعت کاری'}
          </button>
          <button type="button" onClick={() => { setDays(emptyDays()); setSaved(false); }} className="rounded-md border border-ink/20 px-4 py-2">
            حذف همهٔ محدودیت‌ها
          </button>
        </div>
      </div>
    </details>
  );
}
