import { describe, it, expect, beforeAll, afterAll } from 'vitest';
import { notifyDebtBlocked, remindDebts } from '../src/modules/trips/debtReminders';
import { createWorld, type User } from './helpers/world';

const url = process.env.DATABASE_URL;

describe.skipIf(!url)('debt age and reminders (integration)', () => {
  let w: Awaited<ReturnType<typeof createWorld>>;

  const move = (u: User, amount: number) => w.call('POST', '/finance/topups', w.admin, { mobile: u.mobile, amount, note: 'آزمون' });
  const reminders = async (u: User) =>
    ((await w.call('GET', '/notifications', u.token)).json().items as { kind: string; title: string; body: string }[]).filter((n) => n.kind === 'DEBT_REMINDER');
  const age = (u: User, days: number) => w.pool.query(`UPDATE ledger_entries SET created_at = now() - ($2::int * interval '1 day') WHERE user_id = $1`, [u.id, days]);
  const wallet = async (u: User) => (await w.call('GET', '/wallet/me', u.token)).json() as { balance: number; debtDays: number | null };

  beforeAll(async () => {
    w = await createWorld();
  }, 60000);
  afterAll(async () => w.close());

  it('says how many days the debt has lasted, at 3 and at 7 days, once each', async () => {
    const d = await w.makeDriver('راننده اول');
    expect((await wallet(d)).debtDays).toBeNull();
    await move(d, -130000);
    expect((await wallet(d)).debtDays).toBe(0);

    await age(d, 2);
    expect((await wallet(d)).debtDays).toBe(2);
    expect(await remindDebts(w.pool)).toEqual({ reminded: 0 });

    await age(d, 3);
    expect(await remindDebts(w.pool)).toEqual({ reminded: 1 });
    const r = await reminders(d);
    expect(r).toHaveLength(1);
    expect(r[0].title).toContain('3');
    expect(r[0].body).toContain('13000'); // rial -> toman
    expect(await remindDebts(w.pool)).toEqual({ reminded: 0 });

    await age(d, 8); // only the highest age reached is said
    expect(await remindDebts(w.pool)).toEqual({ reminded: 1 });
    expect(await reminders(d)).toHaveLength(2);
    expect(await remindDebts(w.pool)).toEqual({ reminded: 0 });
  });

  it('a debt that is paid and later returns starts again', async () => {
    const d = await w.makeDriver('راننده دوم');
    await move(d, -100000);
    await age(d, 5);
    expect(await remindDebts(w.pool)).toEqual({ reminded: 1 });

    await move(d, 100000); // balance back to zero: no debt
    expect((await wallet(d)).debtDays).toBeNull();
    await move(d, -50000); // a new debt, begun today
    expect((await wallet(d)).debtDays).toBe(0);
    expect(await remindDebts(w.pool)).toEqual({ reminded: 0 });

    await age(d, 3);
    expect(await remindDebts(w.pool)).toEqual({ reminded: 1 });
    expect(await reminders(d)).toHaveLength(2);
  });

  it('is only for drivers in debt, and the finance summary shows the age', async () => {
    const rider = await w.register('مسافر مقروض');
    const ok = await w.makeDriver('راننده سوم');
    await move(rider, -80000);
    await move(ok, 500000);
    await age(rider, 9);
    await age(ok, 9);
    expect(await remindDebts(w.pool)).toEqual({ reminded: 0 });
    expect(await reminders(rider)).toHaveLength(0);
    expect(await reminders(ok)).toHaveLength(0);

    const s = (await w.call('GET', '/finance/summary', w.admin)).json();
    const row = (s.debtors as { mobile: string; debtDays: number | null }[]).find((x) => x.mobile === rider.mobile);
    expect(row?.debtDays).toBe(9);
  });

  it('tells the driver why trips stopped when the debt reaches the ceiling, once per debt', async () => {
    const d = await w.makeDriver('راننده سقف');
    const blocked = async () => ((await w.call('GET', '/notifications', d.token)).json().items as { kind: string; body: string }[]).filter((n) => n.kind === 'DEBT_BLOCKED');
    await w.pool.query(`UPDATE regions SET driver_debt_limit = 500000 WHERE id = (SELECT region_id FROM drivers WHERE user_id = $1)`, [d.id]);

    await move(d, -400000); // under the ceiling
    expect(await notifyDebtBlocked(w.pool)).toEqual({ notified: 0 });
    await move(d, -100000); // 500000 in all: at the ceiling
    expect(await notifyDebtBlocked(w.pool)).toEqual({ notified: 1 });
    const n = await blocked();
    expect(n).toHaveLength(1);
    expect(n[0].body).toContain('50000'); // the ceiling and the debt, in toman
    expect(await notifyDebtBlocked(w.pool)).toEqual({ notified: 0 });

    await move(d, 500000); // paid
    await move(d, -600000); // a new debt over the ceiling
    expect(await notifyDebtBlocked(w.pool)).toEqual({ notified: 1 });
    expect(await blocked()).toHaveLength(2);
  });
});
