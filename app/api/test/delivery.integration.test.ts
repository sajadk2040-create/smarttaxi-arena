import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import type { SmsSender } from '../src/modules/core/sms';
import { createWorld, type Driver, type User } from './helpers/world';

const url = process.env.DATABASE_URL;

describe.skipIf(!url)('delivery of goods with a code (integration)', () => {
  const sent: { mobile: string; text: string }[] = [];
  let smsWorks = true;
  const sms: SmsSender = {
    send: async (mobile, text) => {
      if (!smsWorks) return { ok: false, reason: 'network' };
      sent.push({ mobile, text });
      return { ok: true };
    },
  };
  let w: Awaited<ReturnType<typeof createWorld>>;
  let sender: User;
  let d: Driver;
  const delivery = { tripType: 'DELIVERY', recipientName: 'خانم رضایی', recipientPhone: '۰۹۱۲۳۴۵۶۷۸۹', packageNote: 'شکستنی است' };

  beforeAll(async () => {
    w = await createWorld({ sms });
    sender = await w.register('فرستنده');
    d = await w.makeDriver('راننده بار', { online: true });
  }, 60000);
  afterAll(async () => w.close());

  const notes = async (u: User, kind: string) => ((await w.call('GET', '/notifications', u.token)).json().items as { kind: string }[]).filter((n) => n.kind === kind);
  const toOnTrip = async (id: string) => {
    expect((await w.call('POST', `/trips/${id}/assign`, w.manager.token, { driverId: d.driverId })).statusCode).toBe(200);
    for (const step of ['accept', 'arrive', 'start']) expect((await w.call('POST', `/trips/${id}/${step}`, d.token, {})).statusCode).toBe(200);
  };

  it('a delivery needs a recipient with a valid number; other types are still refused', async () => {
    const { res: none } = await w.requestTrip(sender, { tripType: 'DELIVERY' });
    expect(none.statusCode).toBe(400);
    expect(none.json().error).toBe('recipient_required');
    const { res: bad } = await w.requestTrip(sender, { ...delivery, recipientPhone: '12345' });
    expect(bad.json().error).toBe('recipient_phone_invalid');
    const { res: round } = await w.requestTrip(sender, { tripType: 'ROUND_TRIP' });
    expect(round.json().error).toBe('unsupported_trip_type');
    const { res, id } = await w.requestTrip(sender, delivery);
    expect(res.statusCode).toBe(201);
    expect(res.json()).toMatchObject({ tripType: 'DELIVERY', recipientName: 'خانم رضایی', recipientPhone: '09123456789', packageNote: 'شکستنی است', deliveryCode: null });
    expect(res.json().recipientToken).toMatch(/^[A-Za-z0-9_-]{22}$/); // the secret of the recipient's page
    await w.call('POST', `/trips/${id}/cancel`, sender.token, {});
  });

  it('the recipient is shared with the driver only after the trip is taken', async () => {
    const { id } = await w.requestTrip(sender, delivery);
    await w.call('POST', `/trips/${id}/assign`, w.manager.token, { driverId: d.driverId });
    const offer = (await w.call('GET', '/drivers/me/trips/current', d.token)).json().trip;
    expect(offer.status).toBe('ASSIGNED');
    expect(offer.tripType).toBe('DELIVERY');
    expect(offer.recipientName).toBeNull();
    expect(offer.recipientPhone).toBeNull();
    await w.call('POST', `/trips/${id}/accept`, d.token, {});
    const mine = (await w.call('GET', '/drivers/me/trips/current', d.token)).json().trip;
    expect(mine).toMatchObject({ recipientName: 'خانم رضایی', recipientPhone: '09123456789', packageNote: 'شکستنی است' });
    await w.call('POST', `/trips/${id}/cancel`, sender.token, {});
  });

  it('the code goes to the recipient at the destination; wrong codes are counted; the right one delivers and tells the sender', async () => {
    const { id } = await w.requestTrip(sender, delivery);
    await toOnTrip(id);
    const before = sent.length;

    // before arriving at the destination there is no code to enter, and a delivery cannot be ended the ordinary way
    expect((await w.call('POST', `/trips/${id}/deliver`, d.token, { code: '12345' })).json().error).toBe('code_not_sent');
    expect((await w.call('POST', `/trips/${id}/complete`, d.token, { actualDistanceMeters: 5000 })).json().error).toBe('use_delivery_code');

    const at = await w.call('POST', `/trips/${id}/arrive-destination`, d.token, {});
    expect(at.statusCode).toBe(200);
    expect(at.json().deliveryArrivedAt).not.toBeNull();
    expect(sent).toHaveLength(before + 1);
    expect(sent[before].mobile).toBe('09123456789');
    const code = /\d{5}/.exec(sent[before].text)![0];
    expect(await notes(sender, 'TRIP_AT_DESTINATION')).toHaveLength(1);
    // the sender sees the code too: a recipient without a smartphone cannot open the page, so the driver phones the sender for it
    expect((await w.call('GET', `/trips/${id}`, sender.token)).json().deliveryCode).toBe(code);

    // asking again sends the same code again, and only the first time tells the sender
    await w.call('POST', `/trips/${id}/arrive-destination`, d.token, {});
    expect(sent).toHaveLength(before + 2);
    expect(/\d{5}/.exec(sent[before + 1].text)![0]).toBe(code);
    expect(await notes(sender, 'TRIP_AT_DESTINATION')).toHaveLength(1);

    const wrong = code === '00000' ? '11111' : '00000';
    const miss = await w.call('POST', `/trips/${id}/deliver`, d.token, { code: wrong });
    expect(miss.statusCode).toBe(400);
    expect(miss.json()).toMatchObject({ error: 'wrong_code', attemptsLeft: 4 });
    expect((await w.call('GET', `/trips/${id}`, sender.token)).json().status).toBe('ON_TRIP');

    // a stranger cannot deliver it
    const other = await w.makeDriver('راننده دیگر', { online: true });
    expect((await w.call('POST', `/trips/${id}/deliver`, other.token, { code })).statusCode).toBe(404);

    const ok = await w.call('POST', `/trips/${id}/deliver`, d.token, { code: code.replace(/\d/g, (x) => '۰۱۲۳۴۵۶۷۸۹'[Number(x)]) }); // Persian digits work too
    expect(ok.statusCode).toBe(200);
    const done = (await w.call('GET', `/trips/${id}`, sender.token)).json();
    expect(done.status).toBe('COMPLETED');
    expect(done.deliveredAt).not.toBeNull();
    expect(done.finalFare).toBe(done.estimatedFare); // a delivery keeps its quoted price
    expect(await notes(sender, 'TRIP_DELIVERED')).toHaveLength(1);
    const types = (done.events as { type: string }[]).map((e) => e.type);
    expect(types).toEqual(expect.arrayContaining(['DELIVERY_ARRIVED', 'DELIVERY_CODE_WRONG', 'TRIP_COMPLETED']));
    // it cannot be delivered twice
    expect((await w.call('POST', `/trips/${id}/deliver`, d.token, { code })).statusCode).toBe(409);
  });

  it('five wrong codes lock it; the sender still has the code when the text could not be sent', async () => {
    smsWorks = false;
    const { id } = await w.requestTrip(sender, delivery);
    await toOnTrip(id);
    await w.call('POST', `/trips/${id}/arrive-destination`, d.token, {});
    const seen = (await w.call('GET', `/trips/${id}`, sender.token)).json();
    expect(seen.deliveryCode).toMatch(/^\d{5}$/);
    // the passenger (not a manager) sees it, nobody else does
    const stranger = await w.register('غریبه');
    expect((await w.call('GET', `/trips/${id}`, stranger.token)).statusCode).toBe(404);

    const wrong = seen.deliveryCode === '00000' ? '11111' : '00000';
    for (let i = 4; i >= 0; i--) expect((await w.call('POST', `/trips/${id}/deliver`, d.token, { code: wrong })).json().attemptsLeft).toBe(i);
    const locked = await w.call('POST', `/trips/${id}/deliver`, d.token, { code: seen.deliveryCode });
    expect(locked.statusCode).toBe(429); // even the right code no longer works: a manager decides
    expect(locked.json().error).toBe('too_many_attempts');
    smsWorks = true;
  });

  it("the recipient follows the parcel and gets the code on a page with no login; the driver can phone the sender", async () => {
    // its own sender and driver: the test before this one leaves a delivery locked in the hands of the others
    const sender = await w.register('فرستنده تازه');
    const d = await w.makeDriver('راننده تازه', { online: true });
    const { id, res } = await w.requestTrip(sender, delivery);
    const token = res.json().recipientToken as string;
    const page = async (t = token) => w.app.inject({ method: 'GET', url: `/public/track/${t}` });

    // before anyone has taken it: nothing about a driver
    expect((await page('short')).statusCode).toBe(404);
    expect((await page('x'.repeat(22))).statusCode).toBe(404);
    let v = (await page()).json();
    expect(v).toMatchObject({ status: 'REQUESTED', senderFirstName: 'فرستنده', recipientName: 'خانم رضایی', driver: null, driverLocation: null, deliveryCode: null, deliveredAt: null });
    expect(v.destination.title).toBeTruthy();
    expect((await page()).headers['cache-control']).toBe('no-store');

    expect((await w.call('POST', `/trips/${id}/assign`, w.manager.token, { driverId: d.driverId })).statusCode).toBe(200);
    const offer = (await w.call('GET', '/drivers/me/trips/current', d.token)).json().trip;
    expect(offer.passenger.mobile).toBeUndefined(); // an offer does not show the sender's number
    expect(offer.recipientToken).toBeUndefined(); // the secret stays with the sender
    await w.call('POST', `/trips/${id}/accept`, d.token, {});
    const mine = (await w.call('GET', '/drivers/me/trips/current', d.token)).json().trip;
    expect(mine.passenger.mobile).toBe(sender.mobile);

    // taken: who is coming, but not where (the parcel is not on board yet)
    v = (await page()).json();
    expect(v.driver.firstName).toBe('راننده');
    expect(v.driver.vehicle.plate).toBeTruthy();
    expect(v.driverLocation).toBeNull();

    for (const stepName of ['arrive', 'start']) await w.call('POST', `/trips/${id}/${stepName}`, d.token, {});
    expect((await w.call('POST', '/drivers/me/location', d.token, { lat: 29.62, lng: 52.52 })).statusCode).toBe(200);
    v = (await page()).json();
    expect(v.status).toBe('ON_TRIP');
    expect(v.driverLocation).toMatchObject({ lat: 29.62, lng: 52.52 });
    expect(v.etaMinutes).toBeGreaterThanOrEqual(1);
    expect(v.deliveryCode).toBeNull();

    // at the destination the code appears on the page, and for the sender
    await w.call('POST', `/trips/${id}/arrive-destination`, d.token, {});
    v = (await page()).json();
    expect(v.deliveryCode).toMatch(/^\d{5}$/);
    expect((await w.call('GET', `/trips/${id}`, sender.token)).json().deliveryCode).toBe(v.deliveryCode);
    expect((await w.call('POST', `/trips/${id}/deliver`, d.token, { code: v.deliveryCode })).statusCode).toBe(200);

    // delivered: the page says so, shows no code and no position
    v = (await page()).json();
    expect(v).toMatchObject({ status: 'COMPLETED', deliveryCode: null, driverLocation: null });
    expect(v.deliveredAt).not.toBeNull();
    // a day after the end the link stops working
    await w.pool.query(`UPDATE trips SET completed_at = now() - interval '25 hours' WHERE id = $1`, [id]);
    expect((await page()).statusCode).toBe(404);
  });

  it('the page limits how often one address may ask', async () => {
    const codes: number[] = [];
    for (let i = 0; i < 70; i++) codes.push((await w.app.inject({ method: 'GET', url: `/public/track/${'y'.repeat(22)}` })).statusCode);
    expect(codes.slice(0, 5).every((c) => c === 404)).toBe(true);
    expect(codes).toContain(429);
  });
});
