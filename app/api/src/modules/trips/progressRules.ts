export type ProgressAction = 'arrive' | 'start' | 'complete';

const FLOW: Record<ProgressAction, [from: string, to: string]> = {
  arrive: ['ACCEPTED', 'ARRIVED'],
  start: ['ARRIVED', 'ON_TRIP'],
  complete: ['ON_TRIP', 'COMPLETED'],
};

/** The status a trip moves to, or null when the action is not allowed from `status`. */
export function nextProgress(status: string, action: ProgressAction): string | null {
  const [from, to] = FLOW[action];
  return status === from ? to : null;
}
