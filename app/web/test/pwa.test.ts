import { describe, expect, it } from 'vitest';
import { isIosUserAgent } from '../src/pwa';

describe('isIosUserAgent', () => {
  it('recognises iPhone and iPad Safari', () => {
    expect(isIosUserAgent('Mozilla/5.0 (iPhone; CPU iPhone OS 17_0 like Mac OS X) AppleWebKit/605.1.15 Safari/604.1')).toBe(true);
    expect(isIosUserAgent('Mozilla/5.0 (iPad; CPU OS 17_0 like Mac OS X) AppleWebKit/605.1.15')).toBe(true);
  });
  it('not Android or desktop', () => {
    expect(isIosUserAgent('Mozilla/5.0 (Linux; Android 14; Pixel 8) AppleWebKit/537.36 Chrome/126 Mobile Safari/537.36')).toBe(false);
    expect(isIosUserAgent('Mozilla/5.0 (Windows NT 10.0; Win64; x64) Chrome/126 Safari/537.36')).toBe(false);
  });
});
