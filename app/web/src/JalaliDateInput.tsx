import { useState } from 'react';
import { isoToJalali, jalaliMonthLength, jalaliToIso, monthNames, toFaDigits } from './jalali';

const sel = 'rounded-md border border-ink/20 bg-white px-2 py-2 focus-visible:outline-2 focus-visible:outline-route';

/**
 * Day / month / year pickers in the Jalali calendar. Calls onChange with a Gregorian ISO date
 * (YYYY-MM-DD) once all three are chosen, otherwise with ''. Uncontrolled: pass a new `key` to reset it.
 */
export default function JalaliDateInput({
  value = '',
  onChange,
  label,
  yearsBack = 1,
  yearsAhead = 30,
}: {
  value?: string;
  onChange: (iso: string) => void;
  label: string;
  yearsBack?: number;
  yearsAhead?: number;
}) {
  const nowJ = isoToJalali(new Date().toISOString().slice(0, 10))!;
  const initial = isoToJalali(value);
  const [y, setY] = useState(initial ? String(initial.jy) : '');
  const [m, setM] = useState(initial ? String(initial.jm) : '');
  const [d, setD] = useState(initial ? String(initial.jd) : '');

  const years: number[] = [];
  for (let i = nowJ.jy - yearsBack; i <= nowJ.jy + yearsAhead; i++) years.push(i);
  const maxDay = y && m ? jalaliMonthLength(Number(y), Number(m)) : 31;

  function emit(ny: string, nm: string, nd: string) {
    setY(ny);
    setM(nm);
    let day = nd;
    if (ny && nm && Number(day) > jalaliMonthLength(Number(ny), Number(nm))) day = ''; // e.g. 30 Esfand in a non-leap year
    setD(day);
    onChange(ny && nm && day ? (jalaliToIso(Number(ny), Number(nm), Number(day)) ?? '') : '');
  }

  return (
    <fieldset className="grid gap-1 text-sm">
      <legend className="mb-1">{label}</legend>
      <div className="flex gap-2" dir="rtl">
        <select aria-label={`${label}: روز`} className={sel} value={d} required onChange={(e) => emit(y, m, e.target.value)}>
          <option value="">روز</option>
          {Array.from({ length: maxDay }, (_, i) => i + 1).map((n) => (
            <option key={n} value={n}>
              {toFaDigits(n)}
            </option>
          ))}
        </select>
        <select aria-label={`${label}: ماه`} className={`${sel} flex-1`} value={m} required onChange={(e) => emit(y, e.target.value, d)}>
          <option value="">ماه</option>
          {monthNames.map((name, i) => (
            <option key={name} value={i + 1}>
              {name}
            </option>
          ))}
        </select>
        <select aria-label={`${label}: سال`} className={sel} value={y} required onChange={(e) => emit(e.target.value, m, d)}>
          <option value="">سال</option>
          {years.map((n) => (
            <option key={n} value={n}>
              {toFaDigits(n)}
            </option>
          ))}
        </select>
      </div>
    </fieldset>
  );
}
