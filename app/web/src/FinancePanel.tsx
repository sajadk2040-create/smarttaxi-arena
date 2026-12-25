import { useCallback, useEffect, useState, type FormEvent } from 'react';
import { getCommission, getFinanceSummary, setCommission, setDebtLimit, topUpWallet, type CommissionRegion, type FinanceSummary } from './api';
import { bpsToPercentText, debtAgeText, debtLimitToRial, percentToBps, tomanToRial } from './financeUi';
import { faNumber, formatToman, parseWholeNumber } from './pricingUi';

const card = 'rounded-lg border border-ink/10 bg-white p-4';
const input = 'w-full rounded-md border border-ink/20 bg-white px-3 py-2 focus-visible:outline-2 focus-visible:outline-route';

export default function FinancePanel({ canManage }: { canManage: boolean }) {
  const [summary, setSummary] = useState<FinanceSummary | null>(null);
  const [regions, setRegions] = useState<CommissionRegion[]>([]);
  const [rates, setRates] = useState<Record<string, string>>({});
  const [limits, setLimits] = useState<Record<string, string>>({});
  const [mobile, setMobile] = useState('');
  const [amount, setAmount] = useState('');
  const [negative, setNegative] = useState(false);
  const [note, setNote] = useState('');
  const [msg, setMsg] = useState('');
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);

  const load = useCallback(async () => {
    const [s, c] = await Promise.all([getFinanceSummary(), getCommission()]);
    if (s.data) setSummary(s.data);
    if (c.data) {
      setRegions(c.data.regions);
      setRates(Object.fromEntries(c.data.regions.map((r) => [r.id, bpsToPercentText(r.bps)])));
      setLimits(Object.fromEntries(c.data.regions.map((r) => [r.id, r.debtLimit == null ? '' : String(r.debtLimit / 10)])));
    }
  }, []);
  useEffect(() => {
    load();
  }, [load]);

  async function topup(e: FormEvent) {
    e.preventDefault();
    setMsg('');
    setError('');
    const toman = parseWholeNumber(amount);
    if (toman === null || toman === 0) {
      setError('مبلغ را به تومان و به‌صورت عدد صحیح وارد کنید');
      return;
    }
    setBusy(true);
    const r = await topUpWallet(mobile.trim(), tomanToRial(negative ? -toman : toman), note.trim() || undefined);
    setBusy(false);
    if (r.data) {
      setMsg(`ثبت شد. موجودی ${r.data.fullName}: ${formatToman(r.data.balance)}`);
      setAmount('');
      setNote('');
      load();
    } else setError(r.message ?? 'ثبت انجام نشد');
  }

  async function saveRate(region: CommissionRegion) {
    setMsg('');
    setError('');
    const bps = percentToBps(rates[region.id] ?? '');
    if (bps === null) {
      setError('درصد کمیسیون باید عددی بین ۰ تا ۵۰ با حداکثر دو رقم اعشار باشد');
      return;
    }
    const r = await setCommission(region.id, bps);
    if (r.data) {
      setMsg(`کمیسیون ${region.name} ثبت شد (فقط برای سفرهای بعدی)`);
      load();
    } else setError(r.message ?? 'ثبت انجام نشد');
  }

  async function saveLimit(region: CommissionRegion) {
    setMsg('');
    setError('');
    const limit = debtLimitToRial(limits[region.id] ?? '');
    if (limit === undefined) {
      setError('سقف بدهی را به تومان و فقط با رقم بنویسید (خالی = بدون سقف)');
      return;
    }
    const r = await setDebtLimit(region.id, limit);
    if (r.data) {
      setMsg(limit === null ? `سقف بدهی ${region.name} برداشته شد` : `سقف بدهی ${region.name} ثبت شد`);
      load();
    } else setError(r.message ?? 'ثبت انجام نشد');
  }

  if (!summary) return <p>در حال بارگذاری…</p>;
  return (
    <section className="grid gap-4">
      <div className={`grid gap-2 ${card}`}>
        <h2 className="font-semibold">خلاصهٔ مالی</h2>
        <p className="text-sm">
          درآمد کمیسیون شرکت: <b>{formatToman(summary.platformIncome)}</b>
        </p>
        <p className="text-sm">
          مجموع موجودی کیف پول‌ها: <b>{formatToman(summary.walletCredit)}</b> · مجموع بدهی‌ها: <b className="text-red-700">{formatToman(summary.walletDebt)}</b> ({faNumber(summary.debtorCount)} نفر)
        </p>
        {summary.debtors.length > 0 && (
          <ul className="divide-y divide-ink/10 text-sm">
            {summary.debtors.map((d) => (
              <li key={d.userId} className="flex justify-between py-1.5">
                <span>
                  {d.fullName} <span className="text-ink/60">{d.mobile}</span>
                  {debtAgeText(d.debtDays) && <span className="block text-xs text-ink/60">{debtAgeText(d.debtDays)}</span>}
                </span>
                <b className="text-red-700" dir="ltr">
                  {formatToman(d.balance)}
                </b>
              </li>
            ))}
          </ul>
        )}
      </div>

      {(msg || error) && (
        <p role={error ? 'alert' : 'status'} className={`text-sm ${error ? 'text-red-700' : 'text-route'}`}>
          {error || msg}
        </p>
      )}

      {canManage && (
        <form onSubmit={topup} className={`grid gap-3 ${card}`}>
          <h2 className="font-semibold">شارژ یا اصلاح کیف پول</h2>
          <label className="grid gap-1 text-sm">
            شمارهٔ موبایل کاربر
            <input className={input} inputMode="tel" dir="ltr" value={mobile} onChange={(e) => setMobile(e.target.value)} required />
          </label>
          <div className="flex gap-2">
            <label className="grid flex-1 gap-1 text-sm">
              مبلغ (تومان)
              <input className={input} inputMode="numeric" value={amount} onChange={(e) => setAmount(e.target.value)} required />
            </label>
            <label className="flex items-end gap-1 pb-2 text-sm">
              <input type="checkbox" checked={negative} onChange={(e) => setNegative(e.target.checked)} /> کاهش موجودی
            </label>
          </div>
          <label className="grid gap-1 text-sm">
            توضیح {negative ? '(برای کاهش ضروری است)' : '(اختیاری)'}
            <input className={input} value={note} onChange={(e) => setNote(e.target.value)} maxLength={200} />
          </label>
          <button type="submit" disabled={busy} className="rounded-md bg-route px-4 py-2 font-semibold text-white disabled:opacity-50">
            {busy ? '…' : negative ? 'ثبت کاهش' : 'ثبت شارژ'}
          </button>
        </form>
      )}

      <div className={`grid gap-3 ${card}`}>
        <h2 className="font-semibold">کمیسیون هر منطقه</h2>
        <p className="text-xs text-ink/60">درصد سهم شرکت از کرایهٔ هر سفر پایان‌یافته. تغییر فقط روی سفرهای بعدی اثر دارد.</p>
        {regions.map((r) => (
          <div key={r.id} className="flex items-center gap-2 text-sm">
            <span className="flex-1">{r.name}</span>
            <input
              className="w-24 rounded-md border border-ink/20 px-2 py-1.5"
              inputMode="decimal"
              aria-label={`درصد کمیسیون ${r.name}`}
              value={rates[r.id] ?? ''}
              onChange={(e) => setRates((x) => ({ ...x, [r.id]: e.target.value }))}
              disabled={!canManage}
            />
            <span>٪</span>
            {canManage && (
              <button type="button" onClick={() => saveRate(r)} className="rounded-md border border-ink/20 px-3 py-1.5">
                ذخیره
              </button>
            )}
          </div>
        ))}
      </div>

      <div className={`grid gap-3 ${card}`}>
        <h2 className="font-semibold">سقف بدهی راننده در هر منطقه</h2>
        <p className="text-xs text-ink/60">وقتی بدهی کمیسیون سفرهای نقدی یک راننده به این مبلغ برسد، سفر تازه نمی‌گیرد و نمی‌تواند آنلاین شود (سفر در جریان را تمام می‌کند). خالی = بدون سقف.</p>
        {regions.map((r) => (
          <div key={r.id} className="flex items-center gap-2 text-sm">
            <span className="flex-1">{r.name}</span>
            <input
              className="w-32 rounded-md border border-ink/20 px-2 py-1.5"
              inputMode="numeric"
              aria-label={`سقف بدهی ${r.name}`}
              value={limits[r.id] ?? ''}
              onChange={(e) => setLimits((x) => ({ ...x, [r.id]: e.target.value }))}
              disabled={!canManage}
            />
            <span>تومان</span>
            {canManage && (
              <button type="button" onClick={() => saveLimit(r)} className="rounded-md border border-ink/20 px-3 py-1.5">
                ذخیره
              </button>
            )}
          </div>
        ))}
      </div>
    </section>
  );
}
