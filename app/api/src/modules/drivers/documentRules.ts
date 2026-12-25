export const DOCUMENT_KINDS = ['LICENSE', 'VEHICLE_CARD', 'INSURANCE'] as const;
export type DocumentKind = (typeof DOCUMENT_KINDS)[number];
export type ImageType = 'image/jpeg' | 'image/png' | 'image/webp';

export const MAX_IMAGE_BYTES = 3 * 1024 * 1024;
export const MIN_IMAGE_BYTES = 50;

/** The real type of an image from its first bytes (the Content-Type header is only a claim). */
export function sniffImage(b: Buffer): ImageType | null {
  if (b.length >= 3 && b[0] === 0xff && b[1] === 0xd8 && b[2] === 0xff) return 'image/jpeg';
  if (b.length >= 8 && b.subarray(0, 8).equals(Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]))) return 'image/png';
  if (b.length >= 12 && b.subarray(0, 4).toString('latin1') === 'RIFF' && b.subarray(8, 12).toString('latin1') === 'WEBP') return 'image/webp';
  return null;
}

export function validateImage(b: Buffer): 'too_small' | 'too_large' | 'not_an_image' | null {
  if (b.length < MIN_IMAGE_BYTES) return 'too_small';
  if (b.length > MAX_IMAGE_BYTES) return 'too_large';
  return sniffImage(b) ? null : 'not_an_image';
}

/**
 * The kinds that block approval of a driver: never uploaded, still pending or rejected.
 * An empty list means all required documents are approved.
 */
export function unapprovedKinds(docs: { kind: string; status: string }[]): DocumentKind[] {
  return DOCUMENT_KINDS.filter((k) => !docs.some((d) => d.kind === k && d.status === 'APPROVED'));
}
