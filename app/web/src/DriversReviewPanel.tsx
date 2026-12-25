import { useCallback, useEffect, useState } from 'react';
import { getDriver, listDrivers, reviewDriver, type Driver, type DriverAction, type DriverStatus } from './api';
import DocumentsReview from './DocumentsReview';
import { formatJalali } from './jalali';
import { actionLabel, expiryLabel, expiryState, reviewActions, statusLabel, todayIso } from './driverUi';

const btn = 'rounded-md border border-ink/20 bg-white px-3 py-1.5 text-sm disabled:opacity-50';
const filters: { value: '' | DriverStatus; label: string }[] = [
  { value: 'PENDING', label: 'در انتظار تأیید' },
  { value: 'APPROVED', label: 'تأییدشده' },
  { value: 'SUSPENDED', label: 'تعلیق‌شده' },
  { value: 'REJECTED', label: 'ردشده' },
  { value: '', label: 'همه' },
];

export default function DriversReviewPanel() {
  const [status, setStatus] = useState<'' | DriverStatus>('PENDING');
  const [items, setItems] = useState<Driver[] | null>(null);
  const [open, setOpen] = useState<Driver | null>(null);
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);

  const load = useCallback(async () => {
    const res = await listDrivers(status || undefined);
    if (res.data) {
      setItems(res.data.items);
      setError('');
    } else {
      setError(res.message ?? 'خطا در دریافت رانندگان');
    }
  }, [status]);

  useEffect(() => {
    setItems(null);
    setOpen(null);
    load();
  }, [load]);

  async function show(id: string) {
    const res = await getDriver(id);
    if (res.data) setOpen(res.data);
    else setError(res.message ?? 'خطا در دریافت پرونده');
  }

  async function act(d: Driver, action: DriverAction) {
    let reason: string | undefined;
    if (action === 'approve') {
      if (!window.confirm('این راننده تأیید شود؟')) return;
    } else {
      const text = window.prompt(`دلیل ${actionLabel[action]} (حداقل ۳ حرف):`);
      if (text === null) return;
      reason = text.trim();
    }
    setBusy(true);
    setError('');
    const res = await reviewDriver(d.id, action, reason);
    setBusy(false);
    if (!res.ok) {
      setError(res.message ?? 'انجام نشد');
      return;
    }
    await load();
    await show(d.id);
  }

  const today = todayIso();

  return (
    <section>
      <div className="mb-3 flex items-center justify-between gap-3">
        <h2 className="font-semibold">رانندگان</h2>
        <select
          aria-label="فیلتر وضعیت"
          value={status}
          onChange={(e) => setStatus(e.target.value as '' | DriverStatus)}
          className="rounded-md border border-ink/20 bg-white px-3 py-2 text-sm"
        >
          {filters.map((f) => (
            <option key={f.value} value={f.value}>
              {f.label}
            </option>
          ))}
        </select>
      </div>

      {error && <p role="alert" className="mb-2 text-sm text-red-700">{error}</p>}
      {items === null ? (
        <p>در حال بارگذاری…</p>
      ) : items.length === 0 ? (
        <p className="rounded-lg border border-ink/10 bg-white p-4 text-sm text-ink/60">موردی نیست.</p>
      ) : (
        <ul className="divide-y divide-ink/10 rounded-lg border border-ink/10 bg-white">
          {items.map((d) => (
            <li key={d.id} className="px-4 py-3">
              <button type="button" onClick={() => (open?.id === d.id ? setOpen(null) : show(d.id))} className="flex w-full items-center justify-between gap-3 text-start">
                <span>
                  <span className="font-semibold">{d.fullName}</span>
                  <span className="ms-2 text-sm text-ink/60" dir="ltr">{d.mobile}</span>
                </span>
                <span className="text-sm text-ink/60">
                  {d.regionId ? 'منطقه‌ای' : 'آزاد'} · {statusLabel[d.status]}
                </span>
              </button>

              {open?.id === d.id && (
                <div className="mt-3 grid gap-2 rounded-md bg-ink/5 p-3 text-sm">
                  <p>
                    گواهینامه: <span dir="ltr">{open.licenseNumber}</span> · انقضا: {formatJalali(open.licenseExpiresOn)} ({expiryLabel[expiryState(open.licenseExpiresOn, today)]})
                  </p>
                  {open.rejectReason && <p className="text-red-700">دلیل: {open.rejectReason}</p>}
                  <div>
                    <p className="font-semibold">خودروها</p>
                    {(open.vehicles ?? []).length === 0 ? (
                      <p className="text-ink/60">خودرویی ثبت نشده.</p>
                    ) : (
                      <ul className="mt-1 grid gap-1">
                        {open.vehicles!.map((v) => (
                          <li key={v.id}>
                            {v.plate} · {v.brand} {v.model}
                            {v.isActive && ' · در حال استفاده'} · کارت {expiryLabel[expiryState(v.cardExpiresOn, today)]} · بیمه {expiryLabel[expiryState(v.insuranceExpiresOn, today)]}
                          </li>
                        ))}
                      </ul>
                    )}
                  </div>
                  <DocumentsReview driverId={open.id} />
                  <div className="flex gap-2">
                    {reviewActions(open.status).map((a) => (
                      <button key={a} type="button" className={btn} disabled={busy} onClick={() => act(open, a)}>
                        {actionLabel[a]}
                      </button>
                    ))}
                  </div>
                </div>
              )}
            </li>
          ))}
        </ul>
      )}
    </section>
  );
}
