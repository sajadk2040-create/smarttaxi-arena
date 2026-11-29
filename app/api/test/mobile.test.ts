import { describe, it, expect } from 'vitest';
import { normalizeMobile } from '../src/modules/core/mobile.js';

describe('normalizeMobile', () => {
  it.each([
    '09123456789',
    '+989123456789',
    '0098 912 345 6789',
    '۰۹۱۲۳۴۵۶۷۸۹',
    '٠٩١٢٣٤٥٦٧٨٩',
    '9123456789',
    '989123456789',
    '0912-345-6789',
  ])('accepts %s', (input) => {
    expect(normalizeMobile(input)).toBe('09123456789');
  });

  it.each(['', '123', '08123456789', '0912345678', '091234567890', 'abc'])('rejects %s', (input) => {
    expect(normalizeMobile(input)).toBeNull();
  });
});
