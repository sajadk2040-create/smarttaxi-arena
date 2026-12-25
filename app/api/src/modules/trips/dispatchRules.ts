/** How long a driver has to accept or reject an assigned trip. */
export const OFFER_SECONDS = 120;

export type DriverIssue =
  | 'driver_not_approved'
  | 'driver_wrong_region'
  | 'driver_offline'
  | 'no_active_vehicle'
  | 'document_expired'
  | 'driver_busy'
  | 'batch_full'
  | 'batch_closed';

export type DriverFacts = {
  status: string;
  isOnline: boolean;
  regionId: string | null;
  hasActiveVehicle: boolean;
  /** driver licence and the active vehicle's card and insurance are all still valid */
  documentsValid: boolean;
  hasActiveTrip: boolean;
  /** The trips in progress (including one only offered), for the batch rule. */
  activeTrips?: ActiveTrip[];
};

export type ActiveTrip = { tripType: string; status: string };
/** The trip about to be given, and how many deliveries its region lets one driver carry. */
export type BatchRequest = { tripType: string; maxBatch: number };

/**
 * May a driver who already has these trips take one more? Only a delivery joins deliveries, up to the region's limit, and only while
 * something is still to be picked up: once every parcel on board has been collected the round is a delivery round and takes no new pickups.
 * A ride never mixes with anything: it needs a free driver.
 */
export function batchIssue(active: ActiveTrip[], trip?: BatchRequest): DriverIssue | null {
  if (active.length === 0) return null;
  if (!trip || trip.tripType !== 'DELIVERY' || active.some((a) => a.tripType !== 'DELIVERY')) return 'driver_busy';
  if (active.length >= trip.maxBatch) return trip.maxBatch <= 1 ? 'driver_busy' : 'batch_full';
  if (!active.some((a) => a.status !== 'ON_TRIP')) return 'batch_closed';
  return null;
}

/** Why a driver cannot go online (null = may). */
export function goOnlineIssue(f: DriverFacts): DriverIssue | null {
  if (f.status !== 'APPROVED') return 'driver_not_approved';
  if (!f.hasActiveVehicle) return 'no_active_vehicle';
  if (!f.documentsValid) return 'document_expired';
  return null;
}

/**
 * Why a driver cannot be given a trip of `tripRegionId` (null = may).
 * A free driver (no region) may take trips of any region.
 */
export function assignIssue(f: DriverFacts, tripRegionId: string, trip?: BatchRequest): DriverIssue | null {
  if (f.status !== 'APPROVED') return 'driver_not_approved';
  if (f.regionId !== null && f.regionId !== tripRegionId) return 'driver_wrong_region';
  if (!f.isOnline) return 'driver_offline';
  if (!f.hasActiveVehicle) return 'no_active_vehicle';
  if (!f.documentsValid) return 'document_expired';
  if (f.hasActiveTrip) {
    const active = f.activeTrips ?? [];
    return active.length === 0 ? 'driver_busy' : batchIssue(active, trip);
  }
  return null;
}
