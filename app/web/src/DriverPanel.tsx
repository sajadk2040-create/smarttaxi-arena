import { useCallback, useEffect, useState, type FormEvent } from 'react';
import {
  activateVehicle,
  addVehicle,
  applyDriver,
  archiveVehicle,
  getMyDriver,
  listDriverRegions,
  type Driver,
  type Vehicle,
} from './api';
import DocumentsSection from './DocumentsSection';
import JalaliDateInput from './JalaliDateInput';
import { formatJalali } from './jalali';
import { canActivateVehicle, expiryLabel, expiryState, statusLabel, todayIso } from './driverUi';

const input = 'w-full rounded-md border border-ink/20 bg-white px-3 py-2 focus-visible:outline-2 focus-visible:outline-route';
const btn = 'rounded-md border border-ink/20 bg-white px-3 py-1.5 text-sm disabled:opacity-50';
const primary = 'rounded-md bg-route px-4 py-2 font-semibold text-white disabled:opacity-50';
const tone = { expired: 'text-red-700', soon: 'text-amber-700', ok: 'text-ink/60' } as const;

function ApplyForm({ reapply, onDone }: { reapply: boolean; onDone: () => void }) {
  const [licenseNumber, setLicenseNumber] = useState('');
  const [licenseExpiresOn, setExpires] = useState('');
  const [regionId, setRegionId] = useState('');
  const [regions, setRegions] = useState<{ id: string; name: string }[]>([]);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');

  useEffect(() => {
    listDriverRegions().then((r) => r.data && setRegions(r.data.items));
  }, []);

  async function submit(e: FormEvent) {
    e.preventDefault();
    setBusy(true);
    setError('');
    const res = await applyDriver({ licenseNumber, licenseExpiresOn, ...(regionId ? { regionId } : {}) });
    setBusy(false);
    if (!res.ok) setError(res.message ?? 'ثبت درخواست انجام نشد');
    else onDone();
  }

  return (
    <form onSubmit={submit} className="grid gap-3 rounded-lg border border-ink/10 bg-white p-4">
      <h2 className="font-semibold">{reapply ? 'ثبت درخواست مجدد' : 'درخواست راننده‌شدن'}</h2>
      <label className="grid gap-1 text-sm">
        شمارهٔ گواهینامه
        <input className={input} dir="ltr" value={licenseNumber} onChange={(e) => setLicenseNumber(e.target.value)} required minLength={4} maxLength={30} />
      </label>
      <JalaliDateInput label="تاریخ انقضای گواهینامه" onChange={setExpires} />
      <label className="grid gap-1 text-sm">
        نوع فعالیت
        <select className={input} value={regionId} onChange={(e) => setRegionId(e.target.value)}>
          <option value="">راننده آزاد در شهر</option>
          {regions.map((r) => (
            <option key={r.id} value={r.id}>
              راننده منطقه‌ای: {r.name}
            </option>
          ))}
        </select>
      </label>
      {error && <p role="alert" className="text-sm text-red-700">{error}</p>}
      <button type="submit" disabled={busy} className={primary}>
        {busy ? '…' : 'ثبت درخواست'}
      </button>
    </form>
  );
}

function VehicleForm({ onDone }: { onDone: () => void }) {
  const blank = { plate: '', brand: '', model: '', color: '', cardExpiresOn: '', insuranceExpiresOn: '' };
  const [f, setF] = useState(blank);
  const [formKey, setFormKey] = useState(0);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const set = (k: keyof typeof f) => (e: { target: { value: string } }) => setF({ ...f, [k]: e.target.value });

  async function submit(e: FormEvent) {
    e.preventDefault();
    setBusy(true);
    setError('');
    const res = await addVehicle({
      plate: f.plate,
      brand: f.brand,
      model: f.model,
      ...(f.color ? { color: f.color } : {}),
      cardExpiresOn: f.cardExpiresOn,
      insuranceExpiresOn: f.insuranceExpiresOn,
    });
    setBusy(false);
    if (!res.ok) {
      setError(res.message ?? 'افزودن خودرو انجام نشد');
      return;
    }
    setF(blank);
    setFormKey((k) => k + 1);
    onDone();
  }

  return (
    <form onSubmit={submit} className="mt-3 grid gap-3 sm:grid-cols-2">
      <label className="grid gap-1 text-sm">
        پلاک
        <input className={input} value={f.plate} onChange={set('plate')} required minLength={4} maxLength={20} />
      </label>
      <label className="grid gap-1 text-sm">
        برند
        <input className={input} value={f.brand} onChange={set('brand')} required maxLength={40} />
      </label>
      <label className="grid gap-1 text-sm">
        مدل
        <input className={input} value={f.model} onChange={set('model')} required maxLength={40} />
      </label>
      <label className="grid gap-1 text-sm">
        رنگ (اختیاری)
        <input className={input} value={f.color} onChange={set('color')} maxLength={30} />
      </label>
      <JalaliDateInput key={`c${formKey}`} label="انقضای کارت خودرو" onChange={(v) => setF((p) => ({ ...p, cardExpiresOn: v }))} />
      <JalaliDateInput key={`i${formKey}`} label="انقضای بیمه" onChange={(v) => setF((p) => ({ ...p, insuranceExpiresOn: v }))} />
      {error && <p role="alert" className="text-sm text-red-700 sm:col-span-2">{error}</p>}
      <button type="submit" disabled={busy} className={`${primary} sm:col-span-2`}>
        {busy ? '…' : 'افزودن خودرو'}
      </button>
    </form>
  );
}

function VehicleRow({ v, driver, onChanged, onError }: { v: Vehicle; driver: Driver; onChanged: () => void; onError: (m: string) => void }) {
  const today = todayIso();
  const [busy, setBusy] = useState(false);
  const card = expiryState(v.cardExpiresOn, today);
  const ins = expiryState(v.insuranceExpiresOn, today);

  async function run(fn: () => Promise<{ ok: boolean; message?: string }>) {
    setBusy(true);
    onError('');
    const res = await fn();
    setBusy(false);
    if (!res.ok) onError(res.message ?? 'انجام نشد');
    else onChanged();
  }

  return (
    <li className="flex flex-wrap items-center justify-between gap-2 px-4 py-3">
      <div>
        <p className="font-semibold">
          {v.plate} <span className="font-normal text-ink/70">· {v.brand} {v.model}</span>
          {v.isActive && <span className="ms-2 rounded bg-route px-2 py-0.5 text-xs text-white">در حال استفاده</span>}
        </p>
        <p className="text-xs">
          <span className={tone[card]}>کارت: {formatJalali(v.cardExpiresOn)} ({expiryLabel[card]})</span>
          {' · '}
          <span className={tone[ins]}>بیمه: {formatJalali(v.insuranceExpiresOn)} ({expiryLabel[ins]})</span>
        </p>
      </div>
      <div className="flex gap-2">
        <button type="button" className={btn} disabled={busy || !canActivateVehicle(driver.status, v, today)} onClick={() => run(() => activateVehicle(v.id))}>
          فعال‌سازی
        </button>
        <button
          type="button"
          className={btn}
          disabled={busy}
          onClick={() => window.confirm('این خودرو حذف شود؟') && run(() => archiveVehicle(v.id))}
        >
          حذف
        </button>
      </div>
    </li>
  );
}

export default function DriverPanel() {
  const [driver, setDriver] = useState<Driver | null | undefined>(undefined);
  const [error, setError] = useState('');

  const load = useCallback(async () => {
    const res = await getMyDriver();
    if (res.data) setDriver(res.data);
    else if (res.status === 404) setDriver(null);
    else setError(res.message ?? 'خطا در دریافت اطلاعات');
  }, []);

  useEffect(() => {
    load();
  }, [load]);

  if (driver === undefined) return <p>{error || 'در حال بارگذاری…'}</p>;
  if (driver === null) return <ApplyForm reapply={false} onDone={load} />;

  const vehicles = driver.vehicles ?? [];
  const canAddVehicles = driver.status === 'PENDING' || driver.status === 'APPROVED';

  return (
    <section className="grid gap-4">
      <div className="rounded-lg border border-ink/10 bg-white p-4">
        <p className="flex items-center justify-between">
          <span className="font-semibold">وضعیت پروندهٔ راننده</span>
          <span className="rounded bg-ink/5 px-2 py-0.5 text-sm">{statusLabel[driver.status]}</span>
        </p>
        <p className="mt-2 text-sm text-ink/70">
          گواهینامه: <span dir="ltr">{driver.licenseNumber}</span> · انقضا: {formatJalali(driver.licenseExpiresOn)}
        </p>
        <p className="text-sm text-ink/70">{driver.regionId ? 'راننده منطقه‌ای' : 'راننده آزاد در شهر'}</p>
        {driver.status === 'REJECTED' && driver.rejectReason && <p className="mt-2 text-sm text-red-700">دلیل رد: {driver.rejectReason}</p>}
        {driver.status === 'SUSPENDED' && <p className="mt-2 text-sm text-amber-700">پروندهٔ شما تعلیق شده است؛ با مدیر تماس بگیرید.</p>}
        {driver.status === 'PENDING' && <p className="mt-2 text-sm text-ink/60">پس از تأیید مدیر می‌توانید خودرو را فعال کنید.</p>}
      </div>

      {driver.status === 'REJECTED' && <ApplyForm reapply onDone={load} />}

      {canAddVehicles && (
        <div>
          <h2 className="mb-2 font-semibold">خودروهای من</h2>
          {vehicles.length === 0 ? (
            <p className="rounded-lg border border-ink/10 bg-white p-4 text-sm text-ink/60">هنوز خودرویی ثبت نکرده‌اید.</p>
          ) : (
            <ul className="divide-y divide-ink/10 rounded-lg border border-ink/10 bg-white">
              {vehicles.map((v) => (
                <VehicleRow key={v.id} v={v} driver={driver} onChanged={load} onError={setError} />
              ))}
            </ul>
          )}
          {error && <p role="alert" className="mt-2 text-sm text-red-700">{error}</p>}
          <details className="mt-3 rounded-lg border border-ink/10 bg-white p-4">
            <summary className="cursor-pointer font-semibold">افزودن خودرو</summary>
            <VehicleForm onDone={load} />
          </details>
        </div>
      )}

      <DocumentsSection />
    </section>
  );
}
