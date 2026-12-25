import { faNumber, toLatinDigits } from './pricingUi';

/** The ledger keeps money in rial (integers); screens show toman (rial / 10). */
export const tomanToRial = (toman: number): number => Math.round(toman * 10);

/** Debt ceiling typed in toman: empty = no ceiling (null), a whole number = rials, anything else = undefined (invalid). */
export function debtLimitToRial(text: string): number | null | undefined {
  const t = toLatinDigits(text).replace(/[,،\s]/g, '');
  if (t === '') return null;
  if (!/^\d{1,12}$/.test(t)) return undefined;
  return tomanToRial(Number(t));
}

/** 1000 -> "10", 750 -> "7.5" */
export const bpsToPercentText = (bps: number): string => String(bps / 100);

/** "7.5" -> 750. At most two decimals, at most 50%; null otherwise. */
export function percentToBps(text: string): number | null {
  const t = toLatinDigits(text).replace(/[,\s]/g, '').replace('٫', '.');
  if (!/^\d+(\.\d{1,2})?$/.test(t)) return null;
  const bps = Math.round(Number(t) * 100);
  return bps <= 5000 ? bps : null;
}

export const ledgerKindLabel: Record<string, string> = {
  TOPUP: 'شارژ کیف پول',
  ADJUSTMENT: 'اصلاح موجودی',
  TRIP_PAYMENT: 'پرداخت سفر',
  TRIP_EARNING: 'درآمد سفر',
  COMMISSION_DUE: 'کمیسیون سفر نقدی',
  COMMISSION: 'کمیسیون',
};

export const payLabel = (method: string): string => (method === 'ONLINE' ? 'کیف پول' : 'نقدی');

/** Bar heights in pixels for a small chart; a non-zero value is always visible. */
export function barHeights(values: number[], maxPx: number): number[] {
  const max = Math.max(0, ...values);
  return values.map((v) => (max === 0 || v <= 0 ? 0 : Math.max(2, Math.round((v / max) * maxPx))));
}

/** The period ending on `todayIso` and lasting `days` days (inclusive). */
export function lastDays(todayIso: string, days: number): { from: string; to: string } {
  const d = new Date(`${todayIso}T00:00:00Z`);
  d.setUTCDate(d.getUTCDate() - (days - 1));
  return { from: d.toISOString().slice(0, 10), to: todayIso };
}

/** Today's date in Tehran (UTC+03:30). */
export const tehranTodayIso = (now = new Date()): string => new Date(now.getTime() + 210 * 60_000).toISOString().slice(0, 10);

/** "۲٬۳۰۰ تومان از این درآمد صرف بدهی شد", or '' when none of it did (amounts in rial). */
export const debtSettledText = (rial: number | undefined): string => (rial && rial > 0 ? `${faNumber(Math.round(rial / 10))} تومان از این درآمد صرف بدهی شد` : '');

/** "۳ روز از بدهی می‌گذرد", "بدهی از امروز"; '' when the age is unknown (days from the API, Tehran calendar days). */
export const debtAgeText = (days: number | null | undefined): string =>
  days === null || days === undefined ? '' : days === 0 ? 'بدهی از امروز' : `${faNumber(days)} روز از بدهی می‌گذرد`;
