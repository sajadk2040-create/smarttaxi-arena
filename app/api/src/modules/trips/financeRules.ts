export type PayMethod = 'CASH' | 'ONLINE';
export type LedgerKind = 'TOPUP' | 'ADJUSTMENT' | 'TRIP_PAYMENT' | 'TRIP_EARNING' | 'COMMISSION' | 'COMMISSION_DUE';

export type Entry = { account: 'USER' | 'PLATFORM'; userId: string | null; kind: LedgerKind; amount: number };

/** Basis points: 10000 = 100%, 1000 = 10%. */
export const MAX_BPS = 5000;

/** The platform's share of a fare: one rounding step (down), at the end. */
export const commissionOf = (fare: number, bps: number): number => Math.floor((fare * bps) / 10000);

/**
 * The money movements of a finished trip.
 * - Wallet (ONLINE): the passenger pays the fare, the driver gets it minus the commission, the platform gets the commission.
 * - Cash: the driver already holds the fare, so only the commission is moved: the driver owes it (a negative wallet balance).
 * The amounts of one trip always add up to zero.
 */
export function settlementEntries(input: { fare: number; method: PayMethod; bps: number; passengerId: string; driverUserId: string }): Entry[] {
  const commission = commissionOf(input.fare, input.bps);
  const out: Entry[] = [];
  if (input.method === 'ONLINE') {
    out.push({ account: 'USER', userId: input.passengerId, kind: 'TRIP_PAYMENT', amount: -input.fare });
    if (input.fare - commission > 0) out.push({ account: 'USER', userId: input.driverUserId, kind: 'TRIP_EARNING', amount: input.fare - commission });
  } else if (commission > 0) {
    out.push({ account: 'USER', userId: input.driverUserId, kind: 'COMMISSION_DUE', amount: -commission });
  }
  if (commission > 0) out.push({ account: 'PLATFORM', userId: null, kind: 'COMMISSION', amount: commission });
  return out.filter((e) => e.amount !== 0);
}
