import { describe, expect, it } from 'vitest';
import { isNewVersion, scriptPathOf, shouldAutoApply } from '../src/appUpdate';

const page = (hash: string) =>
  `<!doctype html><html><head><script type="module" crossorigin src="/assets/index-${hash}.js"></script><link rel="stylesheet" href="/assets/index-sL7gNSVU.css"></head><body></body></html>`;

describe('scriptPathOf', () => {
  it('finds the main script of a built page, and not the stylesheet', () => {
    expect(scriptPathOf(page('Dz07QR-f'))).toBe('/assets/index-Dz07QR-f.js');
  });
  it('is null when the page has none (a dev page, an error page)', () => {
    expect(scriptPathOf('<html><script type="module" src="/src/main.tsx"></script></html>')).toBeNull();
    expect(scriptPathOf('')).toBeNull();
  });
});

describe('isNewVersion', () => {
  it('is true only when both are known and differ', () => {
    expect(isNewVersion('/assets/index-a.js', '/assets/index-b.js')).toBe(true);
    expect(isNewVersion('/assets/index-a.js', '/assets/index-a.js')).toBe(false);
    expect(isNewVersion(null, '/assets/index-b.js')).toBe(false);
    expect(isNewVersion('/assets/index-a.js', null)).toBe(false);
  });
});

describe('shouldAutoApply', () => {
  const idle = 3 * 60_000;
  it('waits for an update, for quiet, and for nothing to be typed', () => {
    expect(shouldAutoApply(true, 0, idle, idle, false)).toBe(true);
    expect(shouldAutoApply(false, 0, idle * 10, idle, false)).toBe(false); // no update waiting
    expect(shouldAutoApply(true, 1000, idle, idle, false)).toBe(false); // touched less than 3 minutes ago
    expect(shouldAutoApply(true, 0, idle * 10, idle, true)).toBe(false); // a field is being edited
  });
});

