import { describe, expect, it } from 'vitest';
import type { Vehicle } from '../src/api';
import { canActivateVehicle, expiryState, reviewActions, todayIso } from '../src/driverUi';

const v = (over: Partial<Vehicle> = {}): Vehicle => ({
  id: '1', plate: '11 B 111', brand: 'x', model: 'y', color: null, year: null,
  cardExpiresOn: '2031-01-01', insuranceExpiresOn: '2031-01-01', isActive: false, status: 'ACTIVE', ...over,
});

describe('reviewActions', () => {
  it('mirrors the server transitions', () => {
    expect(reviewActions('PENDING')).toEqual(['approve', 'reject']);
    expect(reviewActions('APPROVED')).toEqual(['suspend']);
    expect(reviewActions('SUSPENDED')).toEqual(['approve']);
    expect(reviewActions('REJECTED')).toEqual([]);
  });
});

describe('expiryState', () => {
  it('valid through the expiry day, expired after', () => {
    expect(expiryState('2030-01-01', '2030-01-01')).toBe('soon');
    expect(expiryState('2029-12-31', '2030-01-01')).toBe('expired');
  });
  it('soon within 30 days, ok beyond', () => {
    expect(expiryState('2030-01-31', '2030-01-01')).toBe('soon');
    expect(expiryState('2030-02-01', '2030-01-01')).toBe('ok');
    expect(expiryState('2030-03-15', '2030-01-01')).toBe('ok');
  });
});

describe('canActivateVehicle', () => {
  const today = '2030-01-01';
  it('needs an approved driver and valid documents', () => {
    expect(canActivateVehicle('APPROVED', v(), today)).toBe(true);
    expect(canActivateVehicle('PENDING', v(), today)).toBe(false);
    expect(canActivateVehicle('APPROVED', v({ insuranceExpiresOn: '2029-12-31' }), today)).toBe(false);
  });
  it('not for the vehicle already in use or an archived one', () => {
    expect(canActivateVehicle('APPROVED', v({ isActive: true }), today)).toBe(false);
    expect(canActivateVehicle('APPROVED', v({ status: 'ARCHIVED' }), today)).toBe(false);
  });
});

describe('todayIso', () => {
  it('uses Tehran time', () => {
    expect(todayIso(new Date('2030-06-01T21:00:00Z'))).toBe('2030-06-02');
  });
});
