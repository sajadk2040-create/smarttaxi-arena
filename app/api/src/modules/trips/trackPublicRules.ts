import { randomBytes } from 'node:crypto';

/** How long a link keeps working after the trip has ended. */
export const LINK_GRACE_HOURS = 24;

/** 128 random bits: 22 characters of base64url. Whoever has it can see that one delivery, so it is never guessable. */
export const newRecipientToken = (): string => randomBytes(16).toString('base64url');
export const isTokenShape = (s: string): boolean => /^[A-Za-z0-9_-]{20,24}$/.test(s);

export const firstName = (full: string): string => full.trim().split(/\s+/)[0] ?? '';

/** The link works while the trip is on and for a day after it ended (delivered or cancelled). */
export function linkOpen(status: string, endedAt: Date | string | null, nowMs: number): boolean {
  if (status !== 'COMPLETED' && status !== 'CANCELLED') return true;
  if (endedAt === null) return false;
  return nowMs - new Date(endedAt).getTime() < LINK_GRACE_HOURS * 3_600_000;
}

/** The recipient sees who the driver is once the trip is taken, but where the driver is only while the parcel is on board. */
export const driverShown = (status: string): boolean => ['ACCEPTED', 'ARRIVED', 'ON_TRIP'].includes(status);
export const locationShown = (status: string): boolean => status === 'ON_TRIP';

/** The address of the page, for a text message; null when the site's public address is not configured. */
export function trackUrl(base: string | undefined, token: string): string | null {
  const b = (base ?? '').trim().replace(/\/+$/, '');
  return b === '' ? null : `${b}/t/${token}`;
}

/** At most `max` asks per `windowMs` for each key; a plain in-memory counter (one API process). */
export function makeLimiter(max: number, windowMs: number, now: () => number = Date.now) {
  const hits = new Map<string, number[]>();
  return (key: string): boolean => {
    const t = now();
    const recent = (hits.get(key) ?? []).filter((x) => t - x < windowMs);
    if (recent.length >= max) {
      hits.set(key, recent);
      return false;
    }
    recent.push(t);
    hits.set(key, recent);
    if (hits.size > 5000) for (const [k, v] of hits) if (v.every((x) => t - x >= windowMs)) hits.delete(k);
    return true;
  };
}
