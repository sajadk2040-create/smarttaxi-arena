import { describe, it, expect, beforeAll, afterAll } from 'vitest';
import { createWorld, type Driver, type User } from './helpers/world';

const url = process.env.DATABASE_URL;
const jpeg = (extra = 200, fill = 7) => Buffer.concat([Buffer.from([0xff, 0xd8, 0xff, 0xe0]), Buffer.alloc(extra, fill)]);

describe.skipIf(!url)('driver documents (integration)', () => {
  let w: Awaited<ReturnType<typeof createWorld>>;
  let rider: User;
  let outsider: User;
  let regional: Driver;
  let free: Driver;

  const put = (token: string, kind: string, body: Buffer, type = 'image/jpeg') =>
    w.call('PUT', `/drivers/me/documents/${kind}`, token, body, { 'content-type': type });

  beforeAll(async () => {
    w = await createWorld();
    rider = await w.register('مسافر');
    outsider = await w.register('غریبه');
    regional = await w.makeDriver('راننده منطقه‌ای', { docs: false });
    free = await w.makeDriver('راننده آزاد', { region: false, docs: false });
  }, 60000);
  afterAll(async () => w.close());

  it('only a driver can upload, only images of a known kind', async () => {
    expect((await w.call('PUT', '/drivers/me/documents/LICENSE', undefined, jpeg(), { 'content-type': 'image/jpeg' })).statusCode).toBe(401);
    expect((await put(rider.token, 'LICENSE', jpeg())).statusCode).toBe(404);
    expect((await put(regional.token, 'PASSPORT', jpeg())).statusCode).toBe(400);
    expect((await put(regional.token, 'LICENSE', jpeg(), 'application/octet-stream')).statusCode).toBe(415);
    const fake = await put(regional.token, 'LICENSE', Buffer.from('<script>alert(1)</script>'.repeat(10)), 'image/png');
    expect(fake.statusCode).toBe(400);
    expect(fake.json().error).toBe('invalid_image');
    const huge = await put(regional.token, 'LICENSE', jpeg(3 * 1024 * 1024 + 10));
    expect(huge.statusCode).toBe(413);
  });

  it('stores an upload as pending and gives it back unchanged', async () => {
    const body = jpeg(300, 9);
    const r = await put(regional.token, 'LICENSE', body);
    expect(r.statusCode).toBe(200);
    expect(r.json()).toMatchObject({ kind: 'LICENSE', status: 'PENDING', contentType: 'image/jpeg', sizeBytes: body.length });
    const list = await w.call('GET', '/drivers/me/documents', regional.token);
    expect(list.json().items).toHaveLength(1);
    const file = await w.call('GET', '/drivers/me/documents/LICENSE/file', regional.token);
    expect(file.statusCode).toBe(200);
    expect(file.headers['content-type']).toBe('image/jpeg');
    expect(file.headers['x-content-type-options']).toBe('nosniff');
    expect(Buffer.compare(file.rawPayload, body)).toBe(0);
    expect((await w.call('GET', '/drivers/me/documents/INSURANCE/file', regional.token)).statusCode).toBe(404);
    expect((await w.call('GET', '/drivers/me/documents', rider.token)).statusCode).toBe(404);
  });

  it('only people who may view this driver can see the photos', async () => {
    const id = regional.driverId;
    expect((await w.call('GET', `/drivers/${id}/documents`, w.manager.token)).statusCode).toBe(200);
    expect((await w.call('GET', `/drivers/${id}/documents`, w.admin)).statusCode).toBe(200);
    expect((await w.call('GET', `/drivers/${id}/documents`, outsider.token)).statusCode).toBe(403);
    expect((await w.call('GET', `/drivers/${id}/documents/LICENSE/file`, outsider.token)).statusCode).toBe(403);
    expect((await w.call('GET', `/drivers/${id}/documents/LICENSE/file`, w.manager.token)).statusCode).toBe(200);
    // a driver without a region is handled by global managers only
    await put(free.token, 'VEHICLE_CARD', jpeg());
    expect((await w.call('GET', `/drivers/${free.driverId}/documents`, w.manager.token)).statusCode).toBe(403);
    expect((await w.call('GET', `/drivers/${free.driverId}/documents`, w.admin)).statusCode).toBe(200);
  });

  it('a reviewer approves or rejects (a reason is required); re-uploading starts over', async () => {
    const id = regional.driverId;
    const review = (token: string, kind: string, body: object) => w.call('POST', `/drivers/${id}/documents/${kind}/review`, token, body);
    expect((await review(outsider.token, 'LICENSE', { decision: 'APPROVE' })).statusCode).toBe(403);
    expect((await review(w.manager.token, 'LICENSE', { decision: 'MAYBE' })).statusCode).toBe(400);
    expect((await review(w.manager.token, 'LICENSE', { decision: 'REJECT' })).json().error).toBe('note_required');
    expect((await review(w.manager.token, 'INSURANCE', { decision: 'APPROVE' })).statusCode).toBe(404);

    const rej = await review(w.manager.token, 'LICENSE', { decision: 'REJECT', note: 'عکس تار است' });
    expect(rej.statusCode).toBe(200);
    expect(rej.json()).toMatchObject({ status: 'REJECTED', reviewNote: 'عکس تار است' });
    expect((await w.call('GET', '/drivers/me/documents', regional.token)).json().items[0]).toMatchObject({ status: 'REJECTED', reviewNote: 'عکس تار است' });

    expect((await put(regional.token, 'LICENSE', jpeg(400))).json()).toMatchObject({ status: 'PENDING', reviewNote: null });
    const ok = await review(w.manager.token, 'LICENSE', { decision: 'APPROVE' });
    expect(ok.json()).toMatchObject({ status: 'APPROVED', reviewNote: null });
  });
});
