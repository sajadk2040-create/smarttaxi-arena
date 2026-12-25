/** A trip can be rated for this long after it ended. */
export const RATING_WINDOW_HOURS = 48;

export function ratingWindowOpen(completedAt: Date | null, now: Date): boolean {
  return completedAt !== null && now.getTime() - completedAt.getTime() <= RATING_WINDOW_HOURS * 3_600_000;
}
