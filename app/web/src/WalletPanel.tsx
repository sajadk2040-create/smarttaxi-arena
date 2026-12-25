import { useEffect, useState } from 'react';
import { getWallet, type Wallet } from './api';
import { debtAgeText, debtSettledText, ledgerKindLabel } from './financeUi';
import { formatJalaliDateTime } from './jalali';
import { faNumber, formatToman } from './pricingUi';

/** My balance and my last movements (passengers and drivers). */
export default function WalletPanel() {
  const [wallet, setWallet] = useState<Wallet | null>(null);
  useEffect(() => {
    getWallet().then((r) => r.data && setWallet(r.data));
  }, []);
  if (!wallet) return <p>در حال بارگذاری…</p>;
  const debt = wallet.balance < 0;
  return (
    <section className="grid gap-4">
      <div className="rounded-lg border border-ink/10 bg-white p-4">
        <p className="text-sm text-ink/60">موجودی کیف پول</p>
        <p className={`text-2xl font-bold ${debt ? 'text-red-700' : ''}`} dir="ltr">
          {formatToman(wallet.balance)}
        </p>
        {debt && <p className="mt-1 text-sm text-red-700">موجودی منفی یعنی بدهی؛ معمولاً کمیسیون سفرهای نقدی که باید به شرکت پرداخت شود.</p>}
        {debt && debtAgeText(wallet.debtDays) && <p className="text-sm text-red-700">{debtAgeText(wallet.debtDays)}</p>}
        <p className="mt-2 text-xs text-ink/60">شارژ کیف پول فعلاً توسط مدیر مالی انجام می‌شود. سفر با پرداخت از کیف پول در فرم درخواست سفر انتخاب می‌شود.</p>
      </div>
      <div className="rounded-lg border border-ink/10 bg-white p-4">
        <h2 className="mb-2 font-semibold">آخرین تراکنش‌ها</h2>
        {wallet.entries.length === 0 && <p className="text-sm text-ink/60">هنوز تراکنشی نیست.</p>}
        <ul className="divide-y divide-ink/10 text-sm">
          {wallet.entries.map((e) => (
            <li key={e.id} className="flex items-center justify-between gap-3 py-2">
              <span>
                {ledgerKindLabel[e.kind] ?? e.kind}
                {e.note ? <span className="text-ink/60"> — {e.note}</span> : null}
                <br />
                <span className="text-xs text-ink/50">{formatJalaliDateTime(e.createdAt)}</span>
              </span>
              <span className="text-end">
                <b className={e.amount < 0 ? 'text-red-700' : 'text-route'} dir="ltr">
                  {e.amount > 0 ? '+' : ''}
                  {faNumber(Math.round(e.amount / 10))}
                </b>
                {e.balanceAfter !== null && <span className="block text-xs text-ink/50">مانده {formatToman(e.balanceAfter)}</span>}
                {debtSettledText(e.settledDebt) && <span className="block text-xs text-route">{debtSettledText(e.settledDebt)}</span>}
              </span>
            </li>
          ))}
        </ul>
      </div>
    </section>
  );
}
