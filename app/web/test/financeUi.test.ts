import { describe, expect, it } from 'vitest';
import { barHeights, bpsToPercentText, debtAgeText, debtLimitToRial, debtSettledText, lastDays, ledgerKindLabel, payLabel, percentToBps, tehranTodayIso, tomanToRial } from '../src/financeUi';

describe('commission input', () => {
  it('converts between percent text and basis points', () => {
    expect(bpsToPercentText(1000)).toBe('10');
    expect(bpsToPercentText(750)).toBe('7.5');
    expect(percentToBps('10')).toBe(1000);
    expect(percentToBps('7.5')).toBe(750);
    expect(percentToBps('۷٫۵')).toBe(750);
    expect(percentToBps('0')).toBe(0);
  });
  it('refuses more than 50%, more than two decimals and junk', () => {
    expect(percentToBps('50')).toBe(5000);
    expect(percentToBps('50.01')).toBeNull();
    expect(percentToBps('7.555')).toBeNull();
    expect(percentToBps('abc')).toBeNull();
    expect(percentToBps('-5')).toBeNull();
  });
});

describe('money units', () => {
  it('toman to rial', () => expect(tomanToRial(23000)).toBe(230000));
  it('labels', () => {
    expect(payLabel('ONLINE')).toBe('کیف پول');
    expect(payLabel('CASH')).toBe('نقدی');
    expect(Object.keys(ledgerKindLabel)).toHaveLength(6);
  });
});

describe('barHeights', () => {
  it('scales to the tallest and keeps small values visible', () => {
    expect(barHeights([0, 50, 100], 100)).toEqual([0, 50, 100]);
    expect(barHeights([1, 1000], 100)).toEqual([2, 100]);
    expect(barHeights([0, 0], 100)).toEqual([0, 0]);
    expect(barHeights([], 100)).toEqual([]);
  });
});

describe('dates', () => {
  it('lastDays is inclusive', () => {
    expect(lastDays('2026-12-01', 7)).toEqual({ from: '2026-11-25', to: '2026-12-01' });
    expect(lastDays('2026-12-01', 1)).toEqual({ from: '2026-12-01', to: '2026-12-01' });
  });
  it('Tehran date', () => expect(tehranTodayIso(new Date('2026-11-28T20:45:00Z'))).toBe('2026-11-29'));
});

describe('debt ceiling input', () => {
  it('empty means no ceiling, toman becomes rials, junk is refused', () => {
    expect(debtLimitToRial('')).toBeNull();
    expect(debtLimitToRial('  ')).toBeNull();
    expect(debtLimitToRial('500000')).toBe(5000000);
    expect(debtLimitToRial('۵۰۰,۰۰۰')).toBe(5000000);
    expect(debtLimitToRial('12.5')).toBeUndefined();
    expect(debtLimitToRial('abc')).toBeUndefined();
  });
});

describe('debtSettledText', () => {
  it('says how much of an earning paid the debt, in toman', () => {
    expect(debtSettledText(23000)).toContain('صرف بدهی شد');
    expect(debtSettledText(23000)).toContain('۲٬۳۰۰');
  });
  it('is empty when none of it did', () => {
    expect(debtSettledText(0)).toBe('');
    expect(debtSettledText(undefined)).toBe('');
  });
});

describe('debtAgeText', () => {
  it('says how long the debt has lasted, or nothing when unknown', () => {
    expect(debtAgeText(0)).toBe('بدهی از امروز');
    expect(debtAgeText(3)).toBe('۳ روز از بدهی می‌گذرد');
    expect(debtAgeText(null)).toBe('');
    expect(debtAgeText(undefined)).toBe('');
  });
});
