export type User = { id: string; fullName: string; mobile: string; status: string };
export type Me = {
  user: User;
  roles: { code: string; scopeType: string; scopeId: string | null }[];
  permissions: string[];
  globalPermissions: string[];
};
export type UserRow = {
  id: string;
  fullName: string;
  mobile: string;
  status: string;
  createdAt: string;
  lastLoginAt: string | null;
  roles: string[];
};
export type Region = {
  id: string;
  code: string;
  name: string;
  description: string | null;
  color: string;
  status: string;
};
export type ApiResult<T> = { ok: boolean; status: number; data: T | null; message?: string };

async function call<T>(path: string, init?: RequestInit): Promise<ApiResult<T>> {
  try {
    const res = await fetch(`/api${path}`, {
      ...init,
      headers: { 'Content-Type': 'application/json', ...(init?.headers ?? {}) },
    });
    let data: unknown = null;
    try {
      data = await res.json();
    } catch {
      data = null;
    }
    const message = (data as { message?: string } | null)?.message;
    return { ok: res.ok, status: res.status, data: res.ok ? (data as T) : null, message };
  } catch {
    return { ok: false, status: 0, data: null, message: 'ارتباط با سرور برقرار نشد' };
  }
}

const post = (path: string, body: object) => call<{ user: User }>(path, { method: 'POST', body: JSON.stringify(body) });

export const getMe = () => call<Me>('/auth/me');
export const login = (mobile: string, password: string) => post('/auth/login', { mobile, password });
export const register = (fullName: string, mobile: string, password: string) =>
  post('/auth/register', { fullName, mobile, password });
export const logout = () => call<null>('/auth/logout', { method: 'POST', body: '{}' });
export const listUsers = () => call<{ total: number; items: UserRow[] }>('/admin/users');
export const listRegions = () => call<{ items: Region[] }>('/regions');
export const createRegion = (body: { code: string; name: string; description?: string; color?: string }) =>
  call<Region>('/regions', { method: 'POST', body: JSON.stringify(body) });

export type Geometry = { type: string; coordinates: unknown };
export type Boundary = {
  id: string;
  regionId: string;
  name: string;
  version: number;
  status: 'DRAFT' | 'ACTIVE' | 'ARCHIVED';
  points: number;
  effectiveFrom: string | null;
  effectiveTo: string | null;
  geometry?: Geometry;
};
export const listBoundaries = (regionId: string) =>
  call<{ items: Boundary[] }>(`/regions/${regionId}/boundaries?includeGeometry=true`);
export const createDraft = (regionId: string, body: { name: string; geometry: Geometry }) =>
  call<Boundary>(`/regions/${regionId}/boundaries`, { method: 'POST', body: JSON.stringify(body) });
export const updateDraft = (boundaryId: string, body: { name?: string; geometry?: Geometry }) =>
  call<Boundary>(`/boundaries/${boundaryId}`, { method: 'PUT', body: JSON.stringify(body) });
export const publishBoundary = (boundaryId: string) =>
  call<Boundary>(`/boundaries/${boundaryId}/publish`, { method: 'POST', body: '{}' });

export type DriverStatus = 'PENDING' | 'APPROVED' | 'REJECTED' | 'SUSPENDED';
export type DriverAction = 'approve' | 'reject' | 'suspend';
export type Vehicle = {
  id: string;
  plate: string;
  brand: string;
  model: string;
  color: string | null;
  year: number | null;
  cardExpiresOn: string;
  insuranceExpiresOn: string;
  isActive: boolean;
  status: string;
};
export type Driver = {
  id: string;
  userId: string;
  regionId: string | null;
  status: DriverStatus;
  licenseNumber: string;
  licenseExpiresOn: string;
  rejectReason: string | null;
  fullName?: string;
  mobile?: string;
  vehicles?: Vehicle[];
};
export type VehicleInput = {
  plate: string;
  brand: string;
  model: string;
  color?: string;
  year?: number;
  cardExpiresOn: string;
  insuranceExpiresOn: string;
};
const json = (body: object) => JSON.stringify(body);
export const getMyDriver = () => call<Driver>('/drivers/me');
export const listDriverRegions = () => call<{ items: { id: string; name: string }[] }>('/drivers/regions');
export const applyDriver = (body: { licenseNumber: string; licenseExpiresOn: string; regionId?: string }) =>
  call<Driver>('/drivers/apply', { method: 'POST', body: json(body) });
export const addVehicle = (body: VehicleInput) => call<Vehicle>('/drivers/me/vehicles', { method: 'POST', body: json(body) });
export const activateVehicle = (id: string) => call<Vehicle>(`/drivers/me/vehicles/${id}/activate`, { method: 'POST', body: '{}' });
export const archiveVehicle = (id: string) => call<null>(`/drivers/me/vehicles/${id}`, { method: 'DELETE', body: '{}' });
export const listDrivers = (status?: DriverStatus) =>
  call<{ items: Driver[] }>(`/drivers${status ? `?status=${status}` : ''}`);
export const getDriver = (id: string) => call<Driver>(`/drivers/${id}`);
export const reviewDriver = (id: string, action: DriverAction, reason?: string) =>
  call<Driver>(`/drivers/${id}/${action}`, { method: 'POST', body: json(reason ? { reason } : {}) });

export type PricingPolicy = {
  id: string;
  regionId: string;
  name: string;
  version: number;
  baseFare: number;
  perKm: number;
  perMinute: number;
  minimumFare: number;
  stopFee: number;
  roundingUnit: number;
  discountEnabled: boolean;
  vehicleMultipliers: Record<string, number>;
  effectiveFrom: string;
  effectiveTo: string | null;
};
export type PricingPolicyInput = Omit<PricingPolicy, 'id' | 'regionId' | 'version' | 'effectiveFrom' | 'effectiveTo'> & { effectiveFrom?: string };
export type FareComponent = { code: string; title: string; quantity: number; unitPrice: number; amount: number };
export type FareEstimate = { policyId: string; policyVersion: number; currency: string; total: number; components: FareComponent[] };
export const listPricingPolicies = (regionId: string) => call<{ items: PricingPolicy[] }>(`/regions/${regionId}/pricing-policies`);
export const createPricingPolicy = (regionId: string, body: PricingPolicyInput) =>
  call<PricingPolicy>(`/regions/${regionId}/pricing-policies`, { method: 'POST', body: JSON.stringify(body) });
export const estimateFare = (body: { regionId: string; distanceMeters: number; durationMinutes: number; stopCount: number; vehicleType?: string }) =>
  call<FareEstimate>('/pricing/estimate', { method: 'POST', body: JSON.stringify(body) });

// ---------- trips (M3) ----------
export type TripStatus = 'SCHEDULED' | 'REQUESTED' | 'ASSIGNED' | 'ACCEPTED' | 'ARRIVED' | 'ON_TRIP' | 'COMPLETED' | 'CANCELLED';
export type Place = { title: string; address: string; lat: number; lng: number };
export type TripEvent = { type: string; actorRole: string; description: string | null; at: string };
export type Trip = {
  id: string;
  code: string;
  status: TripStatus;
  regionId: string;
  driverId: string | null;
  vehicleId: string | null;
  origin: Place;
  destination: Place;
  estimatedDistanceMeters: number;
  estimatedDurationMinutes: number;
  estimatedFare: number;
  paymentMethod: string;
  passengerNote: string | null;
  requestedAt: string;
  scheduledFor: string | null;
  acceptedAt: string | null;
  arrivedAt: string | null;
  startedAt: string | null;
  completedAt: string | null;
  actualDistanceMeters: number | null;
  actualDurationMinutes: number | null;
  finalFare: number | null;
  finalFareComponents: FareComponent[] | null;
  distanceSource?: 'GPS' | 'DRIVER' | null;
  routeSource?: 'ROUTER' | 'CLIENT' | 'STRAIGHT_LINE';
  routeExact?: boolean;
  routeNote?: string | null;
  cancelReason?: string | null;
  fareComponents?: FareComponent[];
  offerExpiresAt?: string | null;
  assignedAt?: string | null;
  /** In the manager's queue: drivers who can take it right now, and whether the offer window ran out with nobody taking it. */
  /** Delivery of goods: who receives it, the state of the code, and (only when the text could not be sent) the code for the sender to pass on. */
  tripType?: 'ONE_WAY' | 'DELIVERY' | string;
  recipientName?: string | null;
  recipientPhone?: string | null;
  packageNote?: string | null;
  deliveryArrivedAt?: string | null;
  deliveredAt?: string | null;
  deliveryCode?: string | null;
  /** The secret of the recipient's page (/t/<token>), for the sender to share. */
  recipientToken?: string | null;
  activeOffers?: number;
  offersClosed?: boolean;
  /** For the driver's own view: who the passenger is and the rating drivers gave. */
  passenger?: { fullName: string; ratingAverage: number | null; ratingCount: number; mobile?: string };
  events?: TripEvent[];
};
export type TripRequest = {
  clientRequestId: string;
  tripType: 'ONE_WAY' | 'DELIVERY';
  paymentMethod: 'CASH' | 'ONLINE';
  origin: Place;
  destination: Place;
  estimatedDistanceMeters: number;
  estimatedDurationMinutes: number;
  passengerNote?: string;
  scheduledFor?: string;
  recipientName?: string;
  recipientPhone?: string;
  packageNote?: string;
};
// the page of the recipient of a delivery: opened with the secret link, no login
// when the driver is here, counting the parcels of the round that come first (no places of other people, only what the stops cost in time)
export type AheadStop = { kind: 'PICKUP' | 'DROPOFF'; mine: boolean; etaMinutes: number | null; travelMinutes: number | null; serviceMinutes: number };
export type TripEtaView =
  | { inRound: false }
  | { inRound: true; located: boolean; approximate: boolean; position: number; parcels: number; pickup: { done: boolean; etaMinutes: number | null }; dropoff: { etaMinutes: number | null }; ahead: AheadStop[] };
export const getTripEta = (tripId: string) => call<TripEtaView>(`/trips/${tripId}/eta`);

export type PublicTrack = {
  status: string;
  senderFirstName: string;
  recipientName: string | null;
  destination: { title: string; lat: number; lng: number };
  driver: { firstName: string; vehicle: { brand: string | null; model: string | null; color: string | null; plate: string | null } } | null;
  driverLocation: { lat: number; lng: number; ageSeconds: number } | null;
  etaMinutes: number | null;
  etaApproximate: boolean | null;
  /** How many stops the driver makes before reaching this recipient. */
  stopsBefore?: number | null;
  arrivedAt: string | null;
  deliveredAt: string | null;
  deliveryCode: string | null;
  cancelled: boolean;
};
export const getPublicTrack = (token: string) => call<PublicTrack>(`/public/track/${token}`);
export const arriveDestination = (tripId: string) => call<Trip>(`/trips/${tripId}/arrive-destination`, { method: 'POST', body: json({}) });
export const deliverTrip = (tripId: string, code: string) => call<Trip>(`/trips/${tripId}/deliver`, { method: 'POST', body: json({ code }) });
export const requestTrip = (body: TripRequest) => call<Trip>('/trips', { method: 'POST', body: json(body) });
export const myTrips = (active: boolean, limit = 10) => call<{ items: Trip[] }>(`/trips/mine?limit=${limit}${active ? '&active=true' : ''}`);
export const myScheduledTrips = () => call<{ items: Trip[] }>('/trips/mine?scheduled=true&limit=10');
export const getTrip = (id: string) => call<Trip>(`/trips/${id}`);
export const cancelTrip = (id: string, reason?: string) => call<Trip>(`/trips/${id}/cancel`, { method: 'POST', body: json(reason ? { reason } : {}) });

export type DebtInfo = { debt: number; limit: number | null; level: 'NONE' | 'WARN' | 'BLOCKED' };
export type Availability = { isOnline: boolean; canGoOnline: boolean; issue: string | null; hasActiveTrip: boolean; debt?: DebtInfo };
export const getAvailability = () => call<Availability>('/drivers/me/availability');
export const setOnline = (online: boolean) => call<{ isOnline: boolean }>('/drivers/me/online', { method: 'POST', body: json({ online }) });
export const getCurrentTrip = () => call<{ trip: Trip | null }>('/drivers/me/trips/current');
export const acceptTrip = (id: string) => call<Trip>(`/trips/${id}/accept`, { method: 'POST', body: '{}' });
export const rejectTrip = (id: string) => call<Trip>(`/trips/${id}/reject`, { method: 'POST', body: '{}' });
export const arriveTrip = (id: string) => call<Trip>(`/trips/${id}/arrive`, { method: 'POST', body: '{}' });
export const startTrip = (id: string) => call<Trip>(`/trips/${id}/start`, { method: 'POST', body: '{}' });
export const completeTrip = (id: string, actualDistanceMeters?: number) =>
  call<Trip>(`/trips/${id}/complete`, { method: 'POST', body: json(actualDistanceMeters === undefined ? {} : { actualDistanceMeters }) });

export type Candidate = {
  driverId: string;
  fullName: string;
  mobile: string;
  regionId: string | null;
  vehicle: { id: string | null; plate: string | null; brand: string | null; model: string | null; color: string | null };
  distanceToOriginMeters: number | null;
  locationAgeSeconds: number | null;
};
export const listQueue = (status?: TripStatus) => call<{ items: Trip[] }>(status ? `/trips?status=${status}` : '/trips');
export const listCandidates = (tripId: string) => call<{ items: Candidate[] }>(`/trips/${tripId}/candidates`);
export const assignTrip = (tripId: string, driverId: string) =>
  call<Trip>(`/trips/${tripId}/assign`, { method: 'POST', body: json({ driverId }) });

// ---------- service areas and live tracking ----------
export type ServiceArea = { id: string; regionId: string; regionName: string; color: string; geometry: Geometry };
export const listServiceAreas = () => call<{ items: ServiceArea[] }>('/service-areas');
export const sendLocation = (body: { lat: number; lng: number; accuracyMeters?: number }) =>
  call<{ recorded: boolean; tracked: boolean; reason?: string }>('/drivers/me/location', { method: 'POST', body: json(body) });
export type TripDriver = {
  driver: {
    fullName: string;
    vehicle: { plate: string | null; brand: string | null; model: string | null; color: string | null };
    rating?: { average: number | null; count: number };
  } | null;
  location: { lat: number; lng: number; ageSeconds: number } | null;
};
export type MapLeg = { distanceMeters: number; durationMinutes: number; source: 'ROUTER' | 'STRAIGHT_LINE'; coordinates: [number, number][] };
export type MapPlace = { title: string; lat: number; lng: number };
export type TripMapData = {
  origin: MapPlace;
  destination: MapPlace;
  driverLocation: { lat: number; lng: number; ageSeconds: number } | null;
  pickup: MapLeg | null;
  trip: MapLeg;
  traveled: { distanceMeters: number; coordinates: [number, number][] } | null;
};
export const getTripMap = (tripId: string) => call<TripMapData>(`/trips/${tripId}/map`);
export const getTripDriver = (tripId: string) => call<TripDriver>(`/trips/${tripId}/driver`);

// ---------- automatic dispatch and working hours ----------
export type DispatchRegion = {
  id: string;
  name: string;
  mode: 'MANUAL' | 'AUTO';
  /** The window in which a waiting trip is offered, the pause between waves, and how many drivers (nearest first) hold it in each wave. */
  offerWindowSeconds: number;
  offerWaveSeconds: number;
  offerWaveSizes: number[];
  /** How many deliveries one driver of the region may carry at once (1 = one at a time). */
  maxBatchTrips: number;
  /** Automatic offers also go to drivers who already carry deliveries, and then a manager approves each one first (when autoBatchApproval). */
  autoBatch: boolean;
  autoBatchApproval: boolean;
};
export type DispatchSettingsChange = Partial<{ mode: 'MANUAL' | 'AUTO'; offerWindowSeconds: number; offerWaveSeconds: number; offerWaveSizes: number[]; maxBatchTrips: number; autoBatch: boolean; autoBatchApproval: boolean }>;
export const getDispatchSettings = () => call<{ regions: DispatchRegion[] }>('/dispatch/settings');
export const saveDispatchSettings = (regionId: string, change: DispatchSettingsChange) =>
  call<DispatchRegion>(`/dispatch/settings/${regionId}`, { method: 'PUT', body: json(change) });
export const setDispatchMode = (regionId: string, mode: 'MANUAL' | 'AUTO') => saveDispatchSettings(regionId, { mode });

// a trip offered to several drivers at once: the first to take it gets it
export type DriverOffer = {
  trip: Trip;
  offer: { id: string; wave: number; offeredAt: string; expiresAt: string };
  distanceToOriginMeters: number | null;
};
// the driver's round when carrying several deliveries: every pickup first, then every drop-off, in the order the trips were accepted
export type PlanStop = { kind: 'PICKUP' | 'DROPOFF'; tripId: string; code: string; title: string; lat: number; lng: number; done: boolean; next: boolean; recipientName: string | null; etaMinutes?: number | null };
export const getMyPlan = () => call<{ trips: Trip[]; stops: PlanStop[] }>('/drivers/me/plan');
// automatic offers on top of a driver's batch that wait for a manager's yes
export type BatchProposal = {
  id: string;
  tripId: string;
  tripCode: string;
  origin: string;
  destination: string;
  fare: number;
  recipientName: string | null;
  driver: { id: string; fullName: string; activeTrips: number };
  distanceMeters: number | null;
  wave: number;
  expiresAt: string;
};
export const listProposals = () => call<{ items: BatchProposal[] }>('/dispatch/proposals');
export const approveProposal = (id: string) => call<{ approved: boolean }>(`/dispatch/proposals/${id}/approve`, { method: 'POST', body: json({}) });
export const rejectProposal = (id: string) => call<{ rejected: boolean }>(`/dispatch/proposals/${id}/reject`, { method: 'POST', body: json({}) });
export const listMyOffers = () => call<{ items: DriverOffer[] }>('/drivers/me/offers');
export const claimTrip = (tripId: string) => call<Trip>(`/trips/${tripId}/claim`, { method: 'POST', body: json({}) });
export const declineTrip = (tripId: string) => call<{ declined: boolean }>(`/trips/${tripId}/decline`, { method: 'POST', body: json({}) });
export const redispatchTrip = (tripId: string) => call<{ restarted: boolean }>(`/trips/${tripId}/redispatch`, { method: 'POST', body: json({}) });

export type ScheduleSlot = { weekday: number; startMinute: number; endMinute: number };
export type Schedule = { slots: ScheduleSlot[]; maxOnlineHours: number; withinNow: boolean };
export const getSchedule = () => call<Schedule>('/drivers/me/schedule');
export const saveSchedule = (slots: ScheduleSlot[]) => call<Schedule>('/drivers/me/schedule', { method: 'PUT', body: json({ slots }) });

// ---------- driver documents and ratings ----------
export type DocKind = 'LICENSE' | 'VEHICLE_CARD' | 'INSURANCE';
export type DocStatus = 'PENDING' | 'APPROVED' | 'REJECTED';
export type DriverDocument = {
  kind: DocKind;
  status: DocStatus;
  contentType: string;
  sizeBytes: number;
  uploadedAt: string;
  reviewNote: string | null;
  reviewedAt: string | null;
};
export const listMyDocuments = () => call<{ items: DriverDocument[] }>('/drivers/me/documents');
export const listDriverDocuments = (driverId: string) => call<{ items: DriverDocument[] }>(`/drivers/${driverId}/documents`);
export const myDocumentUrl = (kind: DocKind, version = '') => `/api/drivers/me/documents/${kind}/file?v=${encodeURIComponent(version)}`;
export const driverDocumentUrl = (driverId: string, kind: DocKind, version = '') =>
  `/api/drivers/${driverId}/documents/${kind}/file?v=${encodeURIComponent(version)}`;
export const reviewDocument = (driverId: string, kind: DocKind, decision: 'APPROVE' | 'REJECT', note?: string) =>
  call<DriverDocument>(`/drivers/${driverId}/documents/${kind}/review`, { method: 'POST', body: json({ decision, ...(note ? { note } : {}) }) });

/** The photo itself is the request body (not JSON), so this does not use `call`. */
export async function uploadMyDocument(kind: DocKind, blob: Blob): Promise<ApiResult<DriverDocument>> {
  try {
    const res = await fetch(`/api/drivers/me/documents/${kind}`, { method: 'PUT', headers: { 'Content-Type': blob.type }, body: blob });
    let data: unknown = null;
    try {
      data = await res.json();
    } catch {
      data = null;
    }
    return { ok: res.ok, status: res.status, data: res.ok ? (data as DriverDocument) : null, message: (data as { message?: string } | null)?.message };
  } catch {
    return { ok: false, status: 0, data: null, message: 'ارتباط با سرور برقرار نشد' };
  }
}

export type MyRating = { role: 'PASSENGER' | 'DRIVER'; canRate: boolean; mine: { stars: number; comment: string | null } | null };
export const getMyRating = (tripId: string) => call<MyRating>(`/trips/${tripId}/rating`);
export const rateTrip = (tripId: string, stars: number, comment?: string) =>
  call<{ role: string; stars: number; comment: string | null }>(`/trips/${tripId}/rating`, {
    method: 'POST',
    body: json({ stars, ...(comment?.trim() ? { comment: comment.trim() } : {}) }),
  });
export type DriverStats = { ratingAverage: number | null; ratingCount: number; tripsCompleted: number };
export const getDriverStats = () => call<DriverStats>('/drivers/me/stats');

// ---------- wallet, finance and reports ----------
export type LedgerEntry = { id: number; kind: string; amount: number; balanceAfter: number | null; settledDebt?: number; note: string | null; tripId: string | null; createdAt: string };
export type Wallet = { balance: number; debtSince?: string | null; debtDays?: number | null; entries: LedgerEntry[] };
export const getWallet = () => call<Wallet>('/wallet/me');
/** amount is in rial; negative = correction */
export const topUpWallet = (mobile: string, amount: number, note?: string) =>
  call<Wallet & { userId: string; fullName: string }>('/finance/topups', { method: 'POST', body: json({ mobile, amount, ...(note ? { note } : {}) }) });
export type CommissionRegion = { id: string; name: string; bps: number; debtLimit?: number | null };
export const getCommission = () => call<{ regions: CommissionRegion[] }>('/finance/commission');
export const setDebtLimit = (regionId: string, limit: number | null) => call<CommissionRegion>(`/finance/debt-limit/${regionId}`, { method: 'PUT', body: json({ limit }) });
export const setCommission = (regionId: string, bps: number) => call<CommissionRegion>(`/finance/commission/${regionId}`, { method: 'PUT', body: json({ bps }) });
export type FinanceSummary = {
  platformIncome: number;
  walletCredit: number;
  walletDebt: number;
  debtorCount: number;
  debtors: { userId: string; fullName: string; mobile: string; balance: number; debtDays?: number | null }[];
};
export const getFinanceSummary = () => call<FinanceSummary>('/finance/summary');

export type ReportSummary = {
  range: { from: string; to: string };
  totals: {
    requested: number; completed: number; cancelled: number; completionRate: number; revenue: number; commission: number;
    averageFare: number; averageDistanceMeters: number; averageWaitMinutes: number; walletTrips: number; cashTrips: number;
  };
  daily: { date: string; requested: number; completed: number; cancelled: number; revenue: number }[];
  topDrivers: { driverId: string; fullName: string; trips: number; revenue: number; ratingAverage: number | null }[];
};
export const getReport = (from: string, to: string, regionId?: string) =>
  call<ReportSummary>(`/reports/summary?from=${from}&to=${to}${regionId ? `&regionId=${regionId}` : ''}`);

export const getPushKey = () => call<{ publicKey: string }>('/push/key');
export const savePushSubscription = (sub: PushSubscriptionJSON) => call<{ subscribed: boolean }>('/push/subscribe', { method: 'POST', body: JSON.stringify(sub) });
export const testPush = () => call<{ devices: number; sent: number; failed: number }>('/push/test', { method: 'POST', body: '{}' });
export const removePushSubscription = (endpoint: string) => call<{ removed: number }>('/push/unsubscribe', { method: 'POST', body: JSON.stringify({ endpoint }) });

export type AppNotification = {
  id: string;
  kind: string;
  title: string;
  body: string | null;
  tripId: string | null;
  createdAt: string;
  readAt: string | null;
  repeatCount?: number;
};
export const listNotifications = () => call<{ items: AppNotification[]; unread: number }>('/notifications?limit=30');
export const markNotificationRead = (id: string) => call<AppNotification>(`/notifications/${id}/read`, { method: 'POST', body: '{}' });
export const markAllNotificationsRead = () => call<{ updated: number }>('/notifications/read-all', { method: 'POST', body: '{}' });
