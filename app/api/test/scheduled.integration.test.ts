import { describe, it, expect, beforeAll, afterAll } from 'vitest';
import { releaseScheduled } from '../src/modules/trips/scheduled';
import { createWorld, type User } from './helpers/world';

const url = process.env.DATABASE_URL;
const inMinutes = (m: number) => new Date(Date.now() + m * 60_000).toISOString();

describe.skipIf(!url)('scheduled trips (integration)', () => {
  let w: Awaited<ReturnType<typeof createWorld>>;
  let rider: User;

  const book = (m: number, who: User = rider) => w.requestTrip(who, { scheduledFor: inMinutes(m) });
  const statusOf = async (id: string) => (await w.pool.query('SELECT status FROM trips WHERE id = $1', [id])).rows[0].status as string;
  const moveTo = (id: string, minutesFromNow: number) => w.pool.query(`UPDATE trips SET scheduled_for = now() + make_interval(mins => $2) WHERE id = $1`, [id, minutesFromNow]);
  const inbox = async (token: string) => (await w.call('GET', '/notifications', token)).json() as { items: { kind: string; title: string }[] };
  const mineScheduled = async (token: string) => (await w.call('GET', '/trips/mine?scheduled=true', token)).json().items as { id: string; status: string; scheduledFor: string }[];

  beforeAll(async () => {
    w = await createWorld();
    rider = await w.register('مسافر');
  }, 60000);
  afterAll(async () => w.close());

  it('books a trip for later and lists it separately from active trips', async () => {
    const { res, id } = await book(120);
    expect(res.statusCode).toBe(201);
    expect(res.json().status).toBe('SCHEDULED');
    expect(res.json().scheduledFor).toBeTruthy();
    expect((await mineScheduled(rider.token)).map((t) => t.id)).toEqual([id]);
    expect((await w.call('GET', '/trips/mine?active=true', rider.token)).json().items).toHaveLength(0);
    const ev = await w.call('GET', `/trips/${id}`, rider.token);
    expect(ev.json().events[0]).toMatchObject({ type: 'TRIP_SCHEDULED' });
    // an unreleased booking is invisible to dispatch
    expect((await w.call('GET', '/trips', w.manager.token)).json().items.map((t: { id: string }) => t.id)).not.toContain(id);
    expect((await w.call('POST', `/trips/${id}/cancel`, rider.token, {})).statusCode).toBe(200);
  });

  it('rejects times that are too soon or too far', async () => {
    const soon = await book(10);
    expect(soon.res.statusCode).toBe(422);
    expect(soon.res.json().error).toBe('schedule_too_soon');
    const far = await book(8 * 24 * 60);
    expect(far.res.statusCode).toBe(422);
    expect(far.res.json().error).toBe('schedule_too_far');
  });

  it('a booking does not stop the passenger from taking a trip now', async () => {
    const { id: later } = await book(180);
    const now = await w.requestTrip(rider);
    expect(now.res.statusCode).toBe(201);
    expect(now.res.json().status).toBe('REQUESTED');
    expect((await w.call('POST', `/trips/${now.id}/cancel`, rider.token, {})).statusCode).toBe(200);
    expect((await w.call('POST', `/trips/${later}/cancel`, rider.token, {})).statusCode).toBe(200);
  });

  it('allows at most 5 bookings at a time', async () => {
    const ids: string[] = [];
    for (let i = 0; i < 5; i++) ids.push((await book(120 + i)).id);
    const sixth = await book(200);
    expect(sixth.res.statusCode).toBe(409);
    expect(sixth.res.json().error).toBe('scheduled_limit');
    for (const id of ids) await w.call('POST', `/trips/${id}/cancel`, rider.token, {});
  });

  it('releases a due booking to the queue and tells the passenger', async () => {
    const { id } = await book(120);
    expect(await releaseScheduled(w.pool)).toEqual({ released: 0, cancelled: 0 }); // not due yet
    await moveTo(id, 10);
    expect(await releaseScheduled(w.pool)).toEqual({ released: 1, cancelled: 0 });
    expect(await statusOf(id)).toBe('REQUESTED');
    expect((await w.call('GET', '/trips', w.manager.token)).json().items.map((t: { id: string }) => t.id)).toContain(id);
    expect((await inbox(rider.token)).items.some((n) => n.kind === 'TRIP_RELEASED')).toBe(true);
    expect((await w.call('GET', '/trips/mine?active=true', rider.token)).json().items[0].id).toBe(id);
    expect((await w.call('POST', `/trips/${id}/cancel`, rider.token, {})).statusCode).toBe(200);
  });

  it('keeps a due booking waiting while the passenger is in another trip, then releases it', async () => {
    const { id } = await book(120);
    const busy = await w.requestTrip(rider);
    await moveTo(id, 5);
    expect(await releaseScheduled(w.pool)).toEqual({ released: 0, cancelled: 0 });
    expect(await statusOf(id)).toBe('SCHEDULED');
    expect((await w.call('POST', `/trips/${busy.id}/cancel`, rider.token, {})).statusCode).toBe(200);
    expect(await releaseScheduled(w.pool)).toEqual({ released: 1, cancelled: 0 });
    expect((await w.call('POST', `/trips/${id}/cancel`, rider.token, {})).statusCode).toBe(200);
  });

  it('cancels a booking that was never released in time', async () => {
    const { id } = await book(120);
    const busy = await w.requestTrip(rider);
    await moveTo(id, -40);
    expect(await releaseScheduled(w.pool)).toEqual({ released: 0, cancelled: 1 });
    expect(await statusOf(id)).toBe('CANCELLED');
    expect((await inbox(rider.token)).items.some((n) => n.title === 'رزرو شما لغو شد')).toBe(true);
    await w.call('POST', `/trips/${busy.id}/cancel`, rider.token, {});
  });

  it('a manager can cancel a booking, with a reason', async () => {
    const { id } = await book(120);
    expect((await w.call('POST', `/trips/${id}/cancel`, w.manager.token, {})).statusCode).toBe(400);
    expect((await w.call('POST', `/trips/${id}/cancel`, w.manager.token, { reason: 'خارج از سرویس' })).statusCode).toBe(200);
    expect(await statusOf(id)).toBe('CANCELLED');
  });
});
