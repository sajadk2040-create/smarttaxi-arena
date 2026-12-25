import { describe, it, expect, beforeAll, afterAll } from 'vitest';
import { notifyOldDebts } from '../src/modules/trips/debtDigest';
import { createWorld, type User } from './helpers/world';

const url = process.env.DATABASE_URL;
type Item = { kind: string; title: string; body: string | null };

describe.skipIf(!url)('old debts digest for finance managers (integration)', () => {
  let w: Awaited<ReturnType<typeof createWorld>>;
  let finance: User;

  const digests = async (token: string) => ((await w.call('GET', '/notifications', token)).json().items as Item[]).filter((n) => n.kind === 'DEBT_DIGEST');
  const move = (u: User, amount: number) => w.call('POST', '/finance/topups', w.admin, { mobile: u.mobile, amount, note: 'آزمون' });
  const age = (u: User, days: number) => w.pool.query(`UPDATE ledger_entries SET created_at = now() - ($2::int * interval '1 day') WHERE user_id = $1`, [u.id, days]);

  beforeAll(async () => {
    w = await createWorld();
    finance = await w.register('مدیر مالی');
    await w.pool.query(`INSERT INTO user_roles (user_id, role_id) SELECT $1, id FROM roles WHERE code = 'FINANCE_MANAGER'`, [finance.id]);
  }, 60000);
  afterAll(async () => w.close());

  it('says nothing until a driver has been in debt for a week', async () => {
    const a = await w.makeDriver('راننده الف');
    await move(a, -90000);
    await age(a, 6);
    expect(await notifyOldDebts(w.pool)).toEqual({ notified: 0 });
    expect(await digests(w.admin)).toHaveLength(0);
  });

  it('tells the finance manager and the admin, not the region manager, and only once per group', async () => {
    const a = await w.makeDriver('راننده ب');
    await move(a, -130000);
    await age(a, 8);
    expect(await notifyOldDebts(w.pool)).toEqual({ notified: 2 });
    const f = await digests(finance.token);
    expect(f).toHaveLength(1);
    expect(f[0].title).toContain('7 روز');
    expect(f[0].body).toContain('راننده ب (8 روز)');
    expect(f[0].body).toContain('13000');
    expect(await digests(w.admin)).toHaveLength(1);
    expect(await digests(w.manager.token)).toHaveLength(0);
    expect(await notifyOldDebts(w.pool)).toEqual({ notified: 0 });

    // the group changes when another driver crosses the week
    const b = await w.makeDriver('راننده ج');
    await move(b, -50000);
    await age(b, 10);
    expect(await notifyOldDebts(w.pool)).toEqual({ notified: 2 });
    const again = await digests(finance.token);
    expect(again).toHaveLength(2);
    expect(again[0].title).toMatch(/^\d+ راننده/);
    expect(await notifyOldDebts(w.pool)).toEqual({ notified: 0 });
  });

  it('does not count passengers in debt', async () => {
    const before = (await digests(w.admin)).length;
    const rider = await w.register('مسافر مقروض');
    await move(rider, -80000);
    await age(rider, 20);
    expect(await notifyOldDebts(w.pool)).toEqual({ notified: 0 });
    expect(await digests(w.admin)).toHaveLength(before);
  });
});
