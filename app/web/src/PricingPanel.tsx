import { useCallback, useEffect, useState, type FormEvent } from 'react';
import { createPricingPolicy, listPricingPolicies, listRegions, type PricingPolicy, type Region } from './api';
import JalaliDateInput from './JalaliDateInput';
import { formatJalaliDateTime } from './jalali';
import {
  faNumber,
  formatRial,
  multipliersToText,
  parseMultipliers,
  parseWholeNumber,
  phaseLabel,
  policyPhase,
  scheduledStartIso,
} from './pricingUi';
import { todayIso } from './driverUi';

const input = 'w-full rounded-md border border-ink/20 bg-white px-3 py-2 focus-visible:outline-2 focus-visible:outline-route';

type Form = { name: string; baseFare: string; perKm: string; perMinute: string; minimumFare: string; stopFee: string; roundingUnit: string; discountEnabled: boolean; multipliers: string };
const blank: Form = { name: '', baseFare: '', perKm: '', perMinute: '', minimumFare: '', stopFee: '', roundingUnit: '1000', discountEnabled: true, multipliers: '' };

function PolicyCard({ p }: { p: PricingPolicy }) {
  const phase = policyPhase(p.effectiveFrom, p.effectiveTo);
  const rows: [string, string][] = [
    ['کرایه پایه', formatRial(p.baseFare)],
    ['هر کیلومتر', formatRial(p.perKm)],
    ['هر دقیقه', formatRial(p.perMinute)],
    ['حداقل کرایه', formatRial(p.minimumFare)],
    ['هر توقف', formatRial(p.stopFee)],
    ['گرد کردن به', formatRial(p.roundingUnit)],
    ['تخفیف', p.discountEnabled ? 'مجاز' : 'غیرمجاز'],
  ];
  return (
    <li className="rounded-lg border border-ink/10 bg-white p-4">
      <p className="flex items-center justify-between gap-2">
        <span className="font-semibold">
          نسخهٔ {faNumber(p.version)} · {p.name}
        </span>
        <span className={`rounded px-2 py-0.5 text-xs ${phase === 'current' ? 'bg-route text-white' : 'bg-ink/5'}`}>{phaseLabel[phase]}</span>
      </p>
      <p className="mt-1 text-xs text-ink/60">
        از {formatJalaliDateTime(p.effectiveFrom)} {p.effectiveTo ? `تا ${formatJalaliDateTime(p.effectiveTo)}` : 'تا اطلاع بعدی'}
      </p>
      <dl className="mt-3 grid gap-x-4 gap-y-1 text-sm sm:grid-cols-2">
        {rows.map(([k, v]) => (
          <div key={k} className="flex justify-between gap-2">
            <dt className="text-ink/60">{k}</dt>
            <dd>{v}</dd>
          </div>
        ))}
      </dl>
      {Object.keys(p.vehicleMultipliers).length > 0 && (
        <p className="mt-2 text-sm text-ink/70" dir="ltr">
          {multipliersToText(p.vehicleMultipliers).split('\n').join(' · ')}
        </p>
      )}
    </li>
  );
}

function PolicyForm({ regionId, latest, onDone }: { regionId: string; latest: PricingPolicy | undefined; onDone: () => void }) {
  const [f, setF] = useState<Form>(blank);
  const [startMode, setStartMode] = useState<'now' | 'date'>('now');
  const [startDate, setStartDate] = useState('');
  const [formKey, setFormKey] = useState(0);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const text = (k: keyof Form) => (e: { target: { value: string } }) => setF({ ...f, [k]: e.target.value });

  function fillFromLatest() {
    if (!latest) return;
    setF({
      name: latest.name,
      baseFare: String(latest.baseFare),
      perKm: String(latest.perKm),
      perMinute: String(latest.perMinute),
      minimumFare: String(latest.minimumFare),
      stopFee: String(latest.stopFee),
      roundingUnit: String(latest.roundingUnit),
      discountEnabled: latest.discountEnabled,
      multipliers: multipliersToText(latest.vehicleMultipliers),
    });
  }

  async function submit(e: FormEvent) {
    e.preventDefault();
    const nums = {
      baseFare: parseWholeNumber(f.baseFare),
      perKm: parseWholeNumber(f.perKm),
      perMinute: parseWholeNumber(f.perMinute),
      minimumFare: parseWholeNumber(f.minimumFare),
      stopFee: parseWholeNumber(f.stopFee),
      roundingUnit: parseWholeNumber(f.roundingUnit),
    };
    if (Object.values(nums).some((v) => v === null || v > 1_000_000_000) || nums.roundingUnit === 0) {
      setError('مبلغ‌ها باید عدد صحیح (ریال) و واحد گرد کردن حداقل ۱ باشد');
      return;
    }
    const mult = parseMultipliers(f.multipliers);
    if (!mult.ok) {
      setError(mult.error);
      return;
    }
    if (startMode === 'date' && (!startDate || startDate <= todayIso())) {
      setError('تاریخ شروع باید از فردا یا بعدتر باشد');
      return;
    }
    setBusy(true);
    setError('');
    const res = await createPricingPolicy(regionId, {
      name: f.name.trim(),
      baseFare: nums.baseFare!,
      perKm: nums.perKm!,
      perMinute: nums.perMinute!,
      minimumFare: nums.minimumFare!,
      stopFee: nums.stopFee!,
      roundingUnit: nums.roundingUnit!,
      discountEnabled: f.discountEnabled,
      vehicleMultipliers: mult.value,
      ...(startMode === 'date' ? { effectiveFrom: scheduledStartIso(startDate) } : {}),
    });
    setBusy(false);
    if (!res.ok) {
      setError(res.message ?? 'ثبت انجام نشد');
      return;
    }
    setF(blank);
    setStartMode('now');
    setStartDate('');
    setFormKey((k) => k + 1);
    onDone();
  }

  const money = (k: keyof Form, label: string) => (
    <label className="grid gap-1 text-sm">
      {label}
      <input className={input} inputMode="numeric" value={f[k] as string} onChange={text(k)} required />
    </label>
  );

  return (
    <form onSubmit={submit} className="grid gap-3 rounded-lg border border-ink/10 bg-white p-4">
      <div className="flex items-center justify-between gap-2">
        <h3 className="font-semibold">نسخهٔ جدید سیاست قیمت</h3>
        {latest && (
          <button type="button" onClick={fillFromLatest} className="text-sm text-route underline">
            پرکردن از آخرین نسخه
          </button>
        )}
      </div>
      <p className="text-xs text-ink/60">همهٔ مبالغ به ریال است. نسخهٔ جدید، نسخهٔ در حال اجرا را از لحظهٔ شروع خودش می‌بندد.</p>
      <label className="grid gap-1 text-sm">
        نام
        <input className={input} value={f.name} onChange={text('name')} required minLength={2} maxLength={80} />
      </label>
      <div className="grid gap-3 sm:grid-cols-2">
        {money('baseFare', 'کرایه پایه')}
        {money('perKm', 'قیمت هر کیلومتر')}
        {money('perMinute', 'قیمت هر دقیقه')}
        {money('minimumFare', 'حداقل کرایه')}
        {money('stopFee', 'هزینهٔ هر توقف')}
        {money('roundingUnit', 'گرد کردن به (ریال)')}
      </div>
      <label className="flex items-center gap-2 text-sm">
        <input type="checkbox" checked={f.discountEnabled} onChange={(e) => setF({ ...f, discountEnabled: e.target.checked })} />
        تخفیف روی این سیاست مجاز باشد
      </label>
      <label className="grid gap-1 text-sm">
        ضریب نوع خودرو (هر خط: نام=ضریب، مثلاً VIP=1.5)
        <textarea className={input} dir="ltr" rows={3} value={f.multipliers} onChange={text('multipliers')} />
      </label>
      <div className="grid gap-2 text-sm">
        <label className="flex items-center gap-2">
          <input type="radio" checked={startMode === 'now'} onChange={() => setStartMode('now')} /> از همین الان
        </label>
        <label className="flex items-center gap-2">
          <input type="radio" checked={startMode === 'date'} onChange={() => setStartMode('date')} /> از ساعت ۰۰:۰۰ یک روز مشخص
        </label>
        {startMode === 'date' && <JalaliDateInput key={formKey} label="تاریخ شروع" onChange={setStartDate} yearsBack={0} yearsAhead={3} />}
      </div>
      {error && <p role="alert" className="text-sm text-red-700">{error}</p>}
      <button type="submit" disabled={busy} className="rounded-md bg-route px-4 py-2 font-semibold text-white disabled:opacity-50">
        {busy ? '…' : 'ثبت نسخهٔ جدید'}
      </button>
    </form>
  );
}

export default function PricingPanel({ canManage }: { canManage: boolean }) {
  const [regions, setRegions] = useState<Region[] | null>(null);
  const [regionId, setRegionId] = useState('');
  const [items, setItems] = useState<PricingPolicy[] | null>(null);
  const [error, setError] = useState('');

  useEffect(() => {
    listRegions().then((r) => {
      if (!r.data) {
        setError(r.message ?? 'خطا در دریافت مناطق');
        setRegions([]);
        return;
      }
      setRegions(r.data.items);
      setRegionId((cur) => cur || r.data!.items[0]?.id || '');
    });
  }, []);

  const load = useCallback(async () => {
    if (!regionId) return;
    const res = await listPricingPolicies(regionId);
    if (res.data) {
      setItems(res.data.items);
      setError('');
    } else {
      setItems([]);
      setError(res.message ?? 'خطا در دریافت سیاست‌ها');
    }
  }, [regionId]);

  useEffect(() => {
    setItems(null);
    load();
  }, [load]);

  if (regions === null) return <p>در حال بارگذاری…</p>;
  if (regions.length === 0) return <p className="rounded-lg border border-ink/10 bg-white p-4 text-sm text-ink/60">{error || 'ابتدا یک منطقه بسازید.'}</p>;

  return (
    <section className="grid gap-4">
      <div className="flex items-center justify-between gap-3">
        <h2 className="font-semibold">قیمت‌گذاری</h2>
        <select aria-label="منطقه" value={regionId} onChange={(e) => setRegionId(e.target.value)} className="rounded-md border border-ink/20 bg-white px-3 py-2 text-sm">
          {regions.map((r) => (
            <option key={r.id} value={r.id}>
              {r.name}
            </option>
          ))}
        </select>
      </div>
      {error && <p role="alert" className="text-sm text-red-700">{error}</p>}
      {items === null ? (
        <p>در حال بارگذاری…</p>
      ) : items.length === 0 ? (
        <p className="rounded-lg border border-ink/10 bg-white p-4 text-sm text-ink/60">برای این منطقه هنوز سیاست قیمتی ثبت نشده است.</p>
      ) : (
        <ul className="grid gap-3">
          {items.map((p) => (
            <PolicyCard key={p.id} p={p} />
          ))}
        </ul>
      )}
      {canManage && regionId && <PolicyForm regionId={regionId} latest={items?.[0]} onDone={load} />}
    </section>
  );
}
