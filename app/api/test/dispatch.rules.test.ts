import { describe, expect, it } from 'vitest';
import { assignIssue, goOnlineIssue, OFFER_SECONDS, type DriverFacts } from '../src/modules/trips/dispatchRules';

const ok: DriverFacts = { status: 'APPROVED', isOnline: true, regionId: 'A', hasActiveVehicle: true, documentsValid: true, hasActiveTrip: false };

describe('goOnlineIssue', () => {
  it('needs an approved driver with an active vehicle and valid documents', () => {
    expect(goOnlineIssue(ok)).toBeNull();
    expect(goOnlineIssue({ ...ok, status: 'PENDING' })).toBe('driver_not_approved');
    expect(goOnlineIssue({ ...ok, status: 'SUSPENDED' })).toBe('driver_not_approved');
    expect(goOnlineIssue({ ...ok, hasActiveVehicle: false })).toBe('no_active_vehicle');
    expect(goOnlineIssue({ ...ok, documentsValid: false })).toBe('document_expired');
  });
});

describe('assignIssue', () => {
  it('accepts an online, free, valid driver of the same region', () => {
    expect(assignIssue(ok, 'A')).toBeNull();
  });
  it('a free driver (no region) may take any region', () => {
    expect(assignIssue({ ...ok, regionId: null }, 'B')).toBeNull();
  });
  it('refuses another region, offline, no vehicle, expired documents and a busy driver', () => {
    expect(assignIssue(ok, 'B')).toBe('driver_wrong_region');
    expect(assignIssue({ ...ok, isOnline: false }, 'A')).toBe('driver_offline');
    expect(assignIssue({ ...ok, hasActiveVehicle: false }, 'A')).toBe('no_active_vehicle');
    expect(assignIssue({ ...ok, documentsValid: false }, 'A')).toBe('document_expired');
    expect(assignIssue({ ...ok, hasActiveTrip: true }, 'A')).toBe('driver_busy');
  });
  it('the approval check comes first', () => {
    expect(assignIssue({ ...ok, status: 'SUSPENDED', isOnline: false }, 'B')).toBe('driver_not_approved');
  });
});

describe('offer window', () => {
  it('is two minutes', () => expect(OFFER_SECONDS).toBe(120));
});
