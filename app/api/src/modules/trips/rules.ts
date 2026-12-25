import { randomInt } from 'node:crypto';

export type TripStatus = 'SCHEDULED' | 'REQUESTED' | 'ASSIGNED' | 'ACCEPTED' | 'ARRIVED' | 'ON_TRIP' | 'COMPLETED' | 'CANCELLED';
export type CancelActor = 'passenger' | 'manager';

export const ACTIVE_STATUSES: TripStatus[] = ['REQUESTED', 'ASSIGNED', 'ACCEPTED', 'ARRIVED', 'ON_TRIP'];

/**
 * Who may cancel when. A passenger may cancel until the driver has arrived (after that a cancellation
 * fee policy is needed); a region manager may cancel any trip that is still in progress.
 */
export function canCancel(status: TripStatus, actor: CancelActor): boolean {
  if (status === 'SCHEDULED') return true; // a booking can be dropped by its passenger or a manager any time before it goes live
  if (actor === 'manager') return ACTIVE_STATUSES.includes(status);
  return status === 'REQUESTED' || status === 'ASSIGNED' || status === 'ACCEPTED';
}

/** Trip code like TR-20261130-482139 (Tehran date + 6 random digits). */
export function tripCode(now: Date = new Date(), rand: () => number = () => randomInt(100000, 1000000)): string {
  const day = new Intl.DateTimeFormat('en-CA', { timeZone: 'Asia/Tehran' }).format(now).replace(/-/g, '');
  return `TR-${day}-${rand()}`;
}
