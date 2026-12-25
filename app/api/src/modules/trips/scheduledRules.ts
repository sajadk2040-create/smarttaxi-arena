/** Rules for trips booked for later. All times are absolute instants; the web turns Tehran wall-clock time into an ISO string. */
export const SCHEDULE = {
  minLeadMinutes: 30, // a booking must be made at least this far ahead
  maxAheadDays: 7,
  releaseLeadMinutes: 15, // the trip joins the dispatch queue this long before the booked time
  graceMinutes: 30, // a booking that still could not be released this long after its time is cancelled
  maxPerPassenger: 5,
} as const;

const MIN = 60_000;

export type ScheduleCheck = 'ok' | 'invalid' | 'too_soon' | 'too_far';

export function checkScheduledFor(whenIso: string, now: Date = new Date()): ScheduleCheck {
  const t = new Date(whenIso).getTime();
  if (!Number.isFinite(t)) return 'invalid';
  if (t - now.getTime() < SCHEDULE.minLeadMinutes * MIN) return 'too_soon';
  if (t - now.getTime() > SCHEDULE.maxAheadDays * 24 * 60 * MIN) return 'too_far';
  return 'ok';
}

/** Time to hand the booking to dispatch. */
export const isDueForRelease = (scheduledFor: Date, now: Date = new Date()) => scheduledFor.getTime() - now.getTime() <= SCHEDULE.releaseLeadMinutes * MIN;

/** Too late to start the trip: the booking is cancelled by the system. */
export const isOverdue = (scheduledFor: Date, now: Date = new Date()) => now.getTime() - scheduledFor.getTime() > SCHEDULE.graceMinutes * MIN;
