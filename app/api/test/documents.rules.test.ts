import { describe, expect, it } from 'vitest';
import { MAX_IMAGE_BYTES, sniffImage, unapprovedKinds, validateImage } from '../src/modules/drivers/documentRules';

const png = (extra = 100) => Buffer.concat([Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]), Buffer.alloc(extra)]);
const jpeg = (extra = 100) => Buffer.concat([Buffer.from([0xff, 0xd8, 0xff, 0xe0]), Buffer.alloc(extra)]);
const webp = (extra = 100) => Buffer.concat([Buffer.from('RIFF'), Buffer.alloc(4), Buffer.from('WEBP'), Buffer.alloc(extra)]);

describe('sniffImage', () => {
  it('recognises jpeg, png and webp by their first bytes', () => {
    expect(sniffImage(jpeg())).toBe('image/jpeg');
    expect(sniffImage(png())).toBe('image/png');
    expect(sniffImage(webp())).toBe('image/webp');
  });
  it('does not trust anything else', () => {
    expect(sniffImage(Buffer.from('<html><script>alert(1)</script></html>'))).toBeNull();
    expect(sniffImage(Buffer.from('GIF89a' + 'x'.repeat(100)))).toBeNull();
    expect(sniffImage(Buffer.from('RIFF....WAVE' + 'x'.repeat(100)))).toBeNull();
    expect(sniffImage(Buffer.alloc(0))).toBeNull();
  });
});

describe('validateImage', () => {
  it('accepts a normal image', () => expect(validateImage(jpeg())).toBeNull());
  it('rejects tiny, huge and non-image data', () => {
    expect(validateImage(Buffer.from([0xff, 0xd8, 0xff]))).toBe('too_small');
    expect(validateImage(jpeg(MAX_IMAGE_BYTES))).toBe('too_large');
    expect(validateImage(Buffer.alloc(500, 1))).toBe('not_an_image');
  });
});

describe('unapprovedKinds', () => {
  const ok = (kind: string, status = 'APPROVED') => ({ kind, status });
  it('is empty only when all three kinds are approved', () => {
    expect(unapprovedKinds([ok('LICENSE'), ok('VEHICLE_CARD'), ok('INSURANCE')])).toEqual([]);
  });
  it('lists missing, pending and rejected kinds', () => {
    expect(unapprovedKinds([])).toEqual(['LICENSE', 'VEHICLE_CARD', 'INSURANCE']);
    expect(unapprovedKinds([ok('LICENSE'), ok('VEHICLE_CARD', 'PENDING'), ok('INSURANCE', 'REJECTED')])).toEqual(['VEHICLE_CARD', 'INSURANCE']);
  });
});
