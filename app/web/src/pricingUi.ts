export const toLatinDigits = (s: string) =>
  s
    .replace(/[۰-۹]/g, (d) => String(d.charCodeAt(0) - 0x06f0))
    .replace(/[٠-٩]/g, (d) => String(d.charCodeAt(0) - 0x0660))
    .replace(/[٬،]/g, ',')
    .replace(/٫/g, '.');

/** Whole number from text typed with Persian or Latin digits and optional thousands separators; null if invalid. */
export function parseWholeNumber(text: string): number | null {
  const t = toLatinDigits(text).replace(/[,\s]/g, '');
  return /^\d+$/.test(t) ? Number(t) : null;
}

/** Non-negative decimal (e.g. "5.5" or "۵٫۵"); null if invalid. */
export function parseDecimal(text: string): number | null {
  const t = toLatinDigits(text).replace(/[,\s]/g, '');
  return /^\d+(\.\d+)?$/.test(t) ? Number(t) : null;
}

export const faNumber = (n: number) => new Intl.NumberFormat('fa-IR').format(n);
export const formatRial = (n: number) => `${faNumber(n)} ریال`;
export const formatToman = (n: number) => `${faNumber(Math.round(n / 10))} تومان`;

export const kmToMeters = (km: number) => Math.round(km * 1000);

/** Start of a scheduled policy: 00:00 Tehran time on the chosen day (Iran has no daylight saving: UTC+3:30). */
export const scheduledStartIso = (dateIso: string) => `${dateIso}T00:00:00+03:30`;

export type MultipliersResult = { ok: true; value: Record<string, number> } | { ok: false; error: string };

/** One "NAME=1.5" per line (also accepts ":"). Factors 0.1 to 10. */
export function parseMultipliers(text: string): MultipliersResult {
  const value: Record<string, number> = {};
  const lines = text.split(/\r?\n/);
  for (let i = 0; i < lines.length; i++) {
    const line = lines[i].trim();
    if (!line) continue;
    const m = /^([^=:]+)[=:](.+)$/.exec(toLatinDigits(line));
    const key = m?.[1].trim() ?? '';
    const num = m ? Number(m[2].trim()) : NaN;
    if (!m || key.length < 1 || key.length > 30 || !Number.isFinite(num) || num < 0.1 || num > 10) {
      return { ok: false, error: `خط ${i + 1} معتبر نیست (نمونه: VIP=1.5، ضریب بین ۰٫۱ و ۱۰)` };
    }
    if (key in value) return { ok: false, error: `نام «${key}» تکراری است` };
    value[key] = num;
  }
  return { ok: true, value };
}

export const multipliersToText = (m: Record<string, number>) => Object.entries(m).map(([k, v]) => `${k}=${v}`).join('\n');

export type PolicyPhase = 'current' | 'scheduled' | 'ended';
export function policyPhase(from: string, to: string | null, now: Date = new Date()): PolicyPhase {
  if (new Date(from) > now) return 'scheduled';
  if (to && new Date(to) <= now) return 'ended';
  return 'current';
}
export const phaseLabel: Record<PolicyPhase, string> = { current: 'در حال اجرا', scheduled: 'زمان‌بندی‌شده', ended: 'پایان‌یافته' };
