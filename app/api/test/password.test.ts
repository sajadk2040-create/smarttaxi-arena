import { describe, it, expect } from 'vitest';
import { hashPassword, verifyPassword } from '../src/modules/core/password.js';

describe('password hashing', () => {
  it('verifies the right password and rejects a wrong one', async () => {
    const h = await hashPassword('s3cret-Pass');
    expect(await verifyPassword('s3cret-Pass', h)).toBe(true);
    expect(await verifyPassword('wrong', h)).toBe(false);
  });

  it('uses a fresh salt each time', async () => {
    const a = await hashPassword('same');
    const b = await hashPassword('same');
    expect(a).not.toBe(b);
  });

  it('rejects malformed stored hashes', async () => {
    expect(await verifyPassword('x', '')).toBe(false);
    expect(await verifyPassword('x', 'plain')).toBe(false);
    expect(await verifyPassword('x', 'scrypt$1$2$3$4')).toBe(false);
  });
});
