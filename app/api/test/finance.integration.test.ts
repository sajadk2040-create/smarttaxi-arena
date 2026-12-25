import { describe, it, expect, beforeAll, afterAll } from 'vitest';
import { createWorld, type Driver, type User } from './helpers/world';

const url = process.env.DATABASE_URL;

describe.skipIf(!url)('wallet, commission and the ledger (integration)', () => {
  let w: Awaited<ReturnType<typeof createWorld>>;
  let rider: User;
  let driver: Driver;

  const topup = (token: string | undefined, body: object) => w.call('POST', '/finance/topups', token, body);
  const balance = async (u: User) => (await w.call('GET', '/wallet/me', u.token)).json().balance as number;
  const tripSum = async (tripId: string) =>
    Number((await w.pool.query('SELECT COALESCE(sum(amount), 0) AS s FROM ledger_entries WHERE trip_id = $1', [tripId])).rows[0].s);

  beforeAll(async () => {
    w = await createWorld();
    rider = await w.register('مسافر');
    driver = await w.makeDriver('راننده', { online: true });
  }, 60000);
  afterAll(async () => w.close());

  it('a wallet trip needs enough balance', async () => {
    expect((await w.call('GET', '/wallet/me')).statusCode).toBe(401);
    expect(await balance(rider)).toBe(0);
    const r = await w.requestTrip(rider, { paymentMethod: 'ONLINE' });
    expect(r.res.statusCode).toBe(409);
    expect(r.res.json().error).toBe('insufficient_balance');
  });

  it('only a finance manager tops up a wallet', async () => {
    expect((await topup(undefined, { mobile: rider.mobile, amount: 500000 })).statusCode).toBe(401);
    expect((await topup(rider.token, { mobile: rider.mobile, amount: 500000 })).statusCode).toBe(403);
    expect((await topup(w.manager.token, { mobile: rider.mobile, amount: 500000 })).statusCode).toBe(403);
    expect((await topup(w.admin, { mobile: '09999999999', amount: 500000 })).json().error).toBe('user_not_found');
    expect((await topup(w.admin, { mobile: rider.mobile, amount: 0 })).statusCode).toBe(400);
    expect((await topup(w.admin, { mobile: rider.mobile, amount: 1.5 })).statusCode).toBe(400);

    const ok = await topup(w.admin, { mobile: rider.mobile, amount: 500000, note: 'شارژ آزمایشی' });
    expect(ok.statusCode).toBe(200);
    expect(ok.json().balance).toBe(500000);
    const wallet = (await w.call('GET', '/wallet/me', rider.token)).json();
    expect(wallet.balance).toBe(500000);
    expect(wallet.entries[0]).toMatchObject({ kind: 'TOPUP', amount: 500000, balanceAfter: 500000, note: 'شارژ آزمایشی' });
  });

  it('a wallet trip charges the passenger, pays the driver and takes the commission', async () => {
    const { res, id } = await w.requestTrip(rider, { paymentMethod: 'ONLINE' });
    expect(res.statusCode).toBe(201);
    expect(res.json().paymentMethod).toBe('ONLINE');
    const done = await w.runTrip(id, driver, 10000);
    expect(done.json().finalFare).toBe(230000);

    expect(await balance(rider)).toBe(270000);
    expect(await balance(driver)).toBe(207000);
    expect(await tripSum(id)).toBe(0);
    const t = (await w.pool.query('SELECT commission_amount, commission_bps FROM trips WHERE id = $1', [id])).rows[0];
    expect(t).toEqual({ commission_amount: 23000, commission_bps: 1000 });
    const kinds = (await w.pool.query('SELECT kind FROM ledger_entries WHERE trip_id = $1 ORDER BY id', [id])).rows.map((r) => r.kind).sort();
    expect(kinds).toEqual(['COMMISSION', 'TRIP_EARNING', 'TRIP_PAYMENT']);
  });

  it('a cash trip leaves the commission as a debt of the driver', async () => {
    const { id } = await w.requestTrip(rider);
    await w.runTrip(id, driver, 10000);
    expect(await balance(driver)).toBe(207000 - 23000);
    expect(await balance(rider)).toBe(270000);
    expect(await tripSum(id)).toBe(0);
    const kinds = (await w.pool.query('SELECT kind FROM ledger_entries WHERE trip_id = $1 ORDER BY id', [id])).rows.map((r) => r.kind).sort();
    expect(kinds).toEqual(['COMMISSION', 'COMMISSION_DUE']);
  });

  it('a trip can only be settled once (the database refuses a second payment)', async () => {
    const t = (await w.pool.query(`SELECT id FROM trips WHERE payment_method = 'ONLINE' LIMIT 1`)).rows[0].id as string;
    await expect(
      w.pool.query(`INSERT INTO ledger_entries (trip_id, account, user_id, kind, amount) VALUES ($1, 'USER', $2, 'TRIP_PAYMENT', -1)`, [t, rider.id]),
    ).rejects.toThrow();
  });

  it('the driver debt ceiling is set per region by a finance manager and can be removed', async () => {
    const put = (token: string, body: unknown) => w.call('PUT', `/finance/debt-limit/${w.regionId}`, token, body);
    expect((await put(w.manager.token, { limit: 5000000 })).statusCode).toBe(403);
    expect((await put(w.admin, { limit: -1 })).statusCode).toBe(400);
    expect((await put(w.admin, { limit: 1.5 })).statusCode).toBe(400);
    const ok = await put(w.admin, { limit: 5000000 });
    expect(ok.statusCode).toBe(200);
    expect(ok.json().debtLimit).toBe(5000000);
    expect((await w.call('GET', '/finance/commission', w.admin)).json().regions[0].debtLimit).toBe(5000000);
    const off = await put(w.admin, { limit: null });
    expect(off.statusCode).toBe(200);
    expect(off.json().debtLimit).toBeNull();
  });

  it('the commission rate is set per region in basis points', async () => {
    const g = await w.call('GET', '/finance/commission', w.admin);
    expect(g.json().regions).toEqual([{ id: w.regionId, name: 'منطقه الف', bps: 1000, debtLimit: null }]);
    expect((await w.call('GET', '/finance/commission', rider.token)).statusCode).toBe(403);
    expect((await w.call('PUT', `/finance/commission/${w.regionId}`, w.manager.token, { bps: 500 })).statusCode).toBe(403);
    expect((await w.call('PUT', `/finance/commission/${w.regionId}`, w.admin, { bps: 5001 })).statusCode).toBe(400);
    expect((await w.call('PUT', `/finance/commission/${w.regionId}`, w.admin, { bps: 12.5 })).statusCode).toBe(400);
    const ok = await w.call('PUT', `/finance/commission/${w.regionId}`, w.admin, { bps: 750 });
    expect(ok.statusCode).toBe(200);
    expect(ok.json().bps).toBe(750);

    const { id } = await w.requestTrip(rider);
    await w.runTrip(id, driver, 10000);
    const t = (await w.pool.query('SELECT commission_amount, commission_bps FROM trips WHERE id = $1', [id])).rows[0];
    expect(t).toEqual({ commission_amount: 17250, commission_bps: 750 });
  });

  it('a negative correction needs a reason when it empties the wallet; the summary shows debts', async () => {
    const bad = await topup(w.admin, { mobile: rider.mobile, amount: -400000 });
    expect(bad.statusCode).toBe(400);
    expect(bad.json().error).toBe('note_required');
    const ok = await topup(w.admin, { mobile: rider.mobile, amount: -400000, note: 'اصلاح' });
    expect(ok.statusCode).toBe(200);
    expect(ok.json().balance).toBe(-130000);
    expect((await w.call('GET', '/wallet/me', rider.token)).json().entries[0].kind).toBe('ADJUSTMENT');

    expect((await w.call('GET', '/finance/summary', w.manager.token)).statusCode).toBe(403);
    const s = await w.call('GET', '/finance/summary', w.admin);
    expect(s.statusCode).toBe(200);
    expect(s.json().platformIncome).toBe(23000 + 23000 + 17250);
    expect(s.json().debtorCount).toBe(1);
    expect(s.json().debtors[0]).toMatchObject({ mobile: rider.mobile, balance: -130000 });
    expect((await w.call('GET', `/finance/users/${rider.id}/wallet`, w.admin)).json().balance).toBe(-130000);
    expect((await w.call('GET', `/finance/users/${rider.id}/wallet`, rider.token)).statusCode).toBe(403);
  });
  it('earnings from a wallet trip pay down the driver debt, and the wallet says how much', async () => {
    expect((await w.call('PUT', `/finance/commission/${w.regionId}`, w.admin, { bps: 1000 })).statusCode).toBe(200); // earlier tests changed the rate
    await w.call('PUT', `/finance/debt-limit/${w.regionId}`, w.admin, { limit: null });
    const p = await w.register('مسافر بدهی');
    const d = await w.makeDriver('راننده بدهکار', { online: true });
    const walletOf = async (u: User) => (await w.call('GET', '/wallet/me', u.token)).json() as { balance: number; entries: { kind: string; amount: number; balanceAfter: number; settledDebt: number }[] };

    // a cash trip: the driver owes the commission
    const cash = await w.requestTrip(p);
    await w.runTrip(cash.id, d, 10000);
    expect((await walletOf(d)).balance).toBe(-23000);
    expect((await walletOf(d)).entries[0]).toMatchObject({ kind: 'COMMISSION_DUE', settledDebt: 0 });

    // a wallet trip: the earning (207 000) first clears the 23 000 debt
    expect((await topup(w.admin, { mobile: p.mobile, amount: 500000 })).statusCode).toBe(200);
    const paid = await w.requestTrip(p, { paymentMethod: 'ONLINE' });
    await w.runTrip(paid.id, d, 10000);
    const after = await walletOf(d);
    expect(after.balance).toBe(184000);
    expect(after.entries[0]).toMatchObject({ kind: 'TRIP_EARNING', amount: 207000, balanceAfter: 184000, settledDebt: 23000 });

    // with no debt left, the next earning settles nothing
    const again = await w.requestTrip(p, { paymentMethod: 'ONLINE' });
    await w.runTrip(again.id, d, 10000);
    expect((await walletOf(d)).entries[0]).toMatchObject({ kind: 'TRIP_EARNING', settledDebt: 0 });
  });
});
