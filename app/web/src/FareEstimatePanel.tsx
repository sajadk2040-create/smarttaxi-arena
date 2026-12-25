import { useEffect, useState, type FormEvent } from 'react';
import { estimateFare, listDriverRegions, type FareEstimate } from './api';
import { faNumber, formatRial, formatToman, kmToMeters, parseDecimal, parseWholeNumber } from './pricingUi';

const input = 'w-full rounded-md border border-ink/20 bg-white px-3 py-2 focus-visible:outline-2 focus-visible:outline-route';

export default function FareEstimatePanel() {
  const [regions, setRegions] = useState<{ id: string; name: string }[]>([]);
  const [regionId, setRegionId] = useState('');
  const [km, setKm] = useState('');
  const [minutes, setMinutes] = useState('');
  const [stops, setStops] = useState('0');
  const [vehicleType, setVehicleType] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const [result, setResult] = useState<FareEstimate | null>(null);

  useEffect(() => {
    listDriverRegions().then((r) => {
      if (!r.data) return;
      setRegions(r.data.items);
      setRegionId((cur) => cur || r.data!.items[0]?.id || '');
    });
  }, []);

  async function submit(e: FormEvent) {
    e.preventDefault();
    const distanceKm = parseDecimal(km);
    const durationMin = parseDecimal(minutes);
    const stopCount = parseWholeNumber(stops);
    if (!regionId || distanceKm === null || durationMin === null || stopCount === null) {
      setError('منطقه، مسافت، زمان و تعداد توقف را درست وارد کنید');
      return;
    }
    setBusy(true);
    setError('');
    setResult(null);
    const res = await estimateFare({
      regionId,
      distanceMeters: kmToMeters(distanceKm),
      durationMinutes: durationMin,
      stopCount,
      ...(vehicleType.trim() ? { vehicleType: vehicleType.trim() } : {}),
    });
    setBusy(false);
    if (res.data) setResult(res.data);
    else setError(res.message ?? 'برآورد انجام نشد');
  }

  return (
    <section className="grid gap-4">
      <form onSubmit={submit} className="grid gap-3 rounded-lg border border-ink/10 bg-white p-4">
        <h2 className="font-semibold">برآورد کرایه</h2>
        <label className="grid gap-1 text-sm">
          منطقه
          <select className={input} value={regionId} onChange={(e) => setRegionId(e.target.value)} required>
            {regions.length === 0 && <option value="">منطقهٔ فعالی نیست</option>}
            {regions.map((r) => (
              <option key={r.id} value={r.id}>
                {r.name}
              </option>
            ))}
          </select>
        </label>
        <div className="grid gap-3 sm:grid-cols-3">
          <label className="grid gap-1 text-sm">
            مسافت (کیلومتر)
            <input className={input} inputMode="decimal" value={km} onChange={(e) => setKm(e.target.value)} required />
          </label>
          <label className="grid gap-1 text-sm">
            زمان (دقیقه)
            <input className={input} inputMode="decimal" value={minutes} onChange={(e) => setMinutes(e.target.value)} required />
          </label>
          <label className="grid gap-1 text-sm">
            تعداد توقف
            <input className={input} inputMode="numeric" value={stops} onChange={(e) => setStops(e.target.value)} required />
          </label>
        </div>
        <label className="grid gap-1 text-sm">
          نوع خودرو (اختیاری، مثلاً VIP)
          <input className={input} dir="ltr" value={vehicleType} onChange={(e) => setVehicleType(e.target.value)} maxLength={30} />
        </label>
        {error && <p role="alert" className="text-sm text-red-700">{error}</p>}
        <button type="submit" disabled={busy} className="rounded-md bg-route px-4 py-2 font-semibold text-white disabled:opacity-50">
          {busy ? '…' : 'محاسبه'}
        </button>
      </form>

      {result && (
        <div className="rounded-lg border border-ink/10 bg-white p-4">
          <p className="text-sm text-ink/60">کرایهٔ برآوردی (نسخهٔ {faNumber(result.policyVersion)} سیاست قیمت)</p>
          <p className="mt-1 text-2xl font-bold">{formatToman(result.total)}</p>
          <p className="text-sm text-ink/60">{formatRial(result.total)}</p>
          <ul className="mt-3 divide-y divide-ink/10 text-sm">
            {result.components
              .filter((c) => c.amount !== 0)
              .map((c) => (
                <li key={c.code} className="flex justify-between py-1.5">
                  <span>{c.title}</span>
                  <span dir="ltr">{faNumber(c.amount)}</span>
                </li>
              ))}
          </ul>
          <p className="mt-2 text-xs text-ink/50">این مبلغ برآورد است؛ مبلغ نهایی سفر پس از پایان محاسبه می‌شود.</p>
        </div>
      )}
    </section>
  );
}
