import type { DocKind, DocStatus } from './api';

export const DOC_KINDS: DocKind[] = ['LICENSE', 'VEHICLE_CARD', 'INSURANCE'];
export const docKindLabel: Record<DocKind, string> = {
  LICENSE: 'گواهینامه',
  VEHICLE_CARD: 'کارت خودرو',
  INSURANCE: 'بیمه‌نامه',
};
export const docStatusLabel: Record<DocStatus, string> = {
  PENDING: 'در انتظار بررسی',
  APPROVED: 'تأیید شد',
  REJECTED: 'رد شد',
};
export const docStatusTone: Record<DocStatus, string> = {
  PENDING: 'text-amber-700',
  APPROVED: 'text-route',
  REJECTED: 'text-red-700',
};

/** Scales a photo down so its longer side is at most `max` pixels (never up). */
export function fitSize(width: number, height: number, max: number): { width: number; height: number } {
  const scale = Math.min(1, max / Math.max(width, height));
  return { width: Math.max(1, Math.round(width * scale)), height: Math.max(1, Math.round(height * scale)) };
}

/** Phone photos are often 5-10 MB; a document only needs about 1600 px. The server accepts at most 3 MB. */
export async function resizeImage(file: File, maxSide = 1600, quality = 0.8): Promise<Blob> {
  const bitmap = await createImageBitmap(file);
  const { width, height } = fitSize(bitmap.width, bitmap.height, maxSide);
  const canvas = document.createElement('canvas');
  canvas.width = width;
  canvas.height = height;
  canvas.getContext('2d')!.drawImage(bitmap, 0, 0, width, height);
  bitmap.close();
  return new Promise((resolve, reject) => canvas.toBlob((b) => (b ? resolve(b) : reject(new Error('resize_failed'))), 'image/jpeg', quality));
}

export const starsText = (n: number): string => '★'.repeat(n) + '☆'.repeat(Math.max(0, 5 - n));
