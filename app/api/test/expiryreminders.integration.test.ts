import { describe, it, expect, beforeAll, afterAll } from 'vitest';
import { remindExpiringDocuments } from '../src/modules/drivers/expiryReminders';
import { createWorld, type Driver } from './helpers/world';

const url = process.env.DATABASE_URL;
const TODAY = `(now() AT TIME ZONE 'Asia/Tehran')::date`;

describe.skipIf(!url)('expiry reminders (integration)', () => {
  let w: Awaited<ReturnType<typeof createWorld>>;

  const reminders = async (d: Driver) =>
    ((await w.call('GET', '/notifications', d.token)).json().items as { kind: string; title: string; body: string }[]).filter((n) => n.kind === 'EXPIRY_REMINDER');
  const licenceIn = (d: Driver, days: number) => w.pool.query(`UPDATE drivers SET license_expires_on = ${TODAY} + $2::int WHERE id = $1`, [d.driverId, days]);
  const insuranceIn = (d: Driver, days: number) => w.pool.query(`UPDATE vehicles SET insurance_expires_on = ${TODAY} + $2::int WHERE id = $1`, [d.vehicleId, days]);

  beforeAll(async () => {
    w = await createWorld();
  }, 60000);
  afterAll(async () => w.close());

  it('reminds once about a licence that expires within a week', async () => {
    const d = await w.makeDriver('راننده اول');
    await licenceIn(d, 3);
    expect(await remindExpiringDocuments(w.pool)).toEqual({ reminded: 1 });
    const r = await reminders(d);
    expect(r).toHaveLength(1);
    expect(r[0].title).toContain('گواهینامه');
    expect(r[0].body).toContain('3 روز دیگر');
    expect(await remindExpiringDocuments(w.pool)).toEqual({ reminded: 0 }); // the same date is never repeated
    expect(await reminders(d)).toHaveLength(1);

    // a renewed licence that is soon to expire again is news again
    await licenceIn(d, 6);
    expect(await remindExpiringDocuments(w.pool)).toEqual({ reminded: 1 });
    expect(await reminders(d)).toHaveLength(2);
  });

  it('covers the insurance of the active vehicle and says "today" on the last day', async () => {
    const d = await w.makeDriver('راننده دوم');
    await insuranceIn(d, 0);
    expect(await remindExpiringDocuments(w.pool)).toEqual({ reminded: 1 });
    const r = await reminders(d);
    expect(r[0].title).toContain('بیمه');
    expect(r[0].body).toContain('امروز');
  });

  it('says nothing about far-away, already expired or unapproved cases', async () => {
    const far = await w.makeDriver('راننده سوم');
    const gone = await w.makeDriver('راننده چهارم');
    const pending = await w.makeDriver('راننده پنجم', { approve: false });
    await licenceIn(far, 20);
    await licenceIn(gone, -1); // s025 suspends this one, no reminder
    await licenceIn(pending, 2);
    expect(await remindExpiringDocuments(w.pool)).toEqual({ reminded: 0 });
    for (const d of [far, gone, pending]) expect(await reminders(d)).toHaveLength(0);
  });
});
