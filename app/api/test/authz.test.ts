import { describe, it, expect } from 'vitest';
import { allPermissions, can, type Grant } from '../src/modules/core/authz.js';

const global: Grant = { roleCode: 'SUPER_ADMIN', scopeType: 'GLOBAL', scopeId: null, permissions: ['users.view', 'trips.view'] };
const regionA: Grant = { roleCode: 'REGION_MANAGER', scopeType: 'REGION', scopeId: 'A', permissions: ['drivers.approve'] };

describe('can()', () => {
  it('without a scope, any grant with the permission is enough', () => {
    expect(can([regionA], 'drivers.approve')).toBe(true);
    expect(can([regionA], 'users.view')).toBe(false);
  });

  it('a GLOBAL grant covers every scope', () => {
    expect(can([global], 'trips.view', { type: 'REGION', id: 'Z' })).toBe(true);
  });

  it('a scoped grant covers only its own scope', () => {
    expect(can([regionA], 'drivers.approve', { type: 'REGION', id: 'A' })).toBe(true);
    expect(can([regionA], 'drivers.approve', { type: 'REGION', id: 'B' })).toBe(false);
    expect(can([regionA], 'drivers.approve', { type: 'SHOP', id: 'A' })).toBe(false);
  });

  it('allPermissions merges and sorts without duplicates', () => {
    expect(allPermissions([global, regionA, global])).toEqual(['drivers.approve', 'trips.view', 'users.view']);
  });
});
