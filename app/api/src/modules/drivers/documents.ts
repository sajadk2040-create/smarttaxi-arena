import type { FastifyPluginAsync, FastifyReply, FastifyRequest } from 'fastify';
import type { Pool } from 'pg';
import { z } from 'zod';
import { audit } from '../core/auth.js';
import { can, canGlobal } from '../core/authz.js';
import { Fail, sendError } from '../trips/dispatch.js';
import { DOC_LABEL, suspendDriver } from './autoSuspend.js';
import { DOCUMENT_KINDS, MAX_IMAGE_BYTES, sniffImage, validateImage } from './documentRules.js';

const kindSchema = z.enum(DOCUMENT_KINDS);
const idParam = z.object({ id: z.string().uuid() });
const reviewSchema = z.object({ decision: z.enum(['APPROVE', 'REJECT']), note: z.string().trim().max(200).optional() });

type DocRow = {
  kind: string;
  status: string;
  content_type: string;
  size_bytes: number;
  review_note: string | null;
  uploaded_at: Date;
  reviewed_at: Date | null;
};
const docOut = (d: DocRow) => ({
  kind: d.kind,
  status: d.status,
  contentType: d.content_type,
  sizeBytes: d.size_bytes,
  uploadedAt: d.uploaded_at,
  reviewNote: d.review_note,
  reviewedAt: d.reviewed_at,
});
const META = 'kind, status, content_type, size_bytes, review_note, uploaded_at, reviewed_at';

export const documentRoutes: FastifyPluginAsync<{ pool: Pool }> = async (app, { pool }) => {
  // raw image bodies (no multipart dependency); the browser shrinks photos before sending
  app.addContentTypeParser(['image/jpeg', 'image/png', 'image/webp'], { parseAs: 'buffer', bodyLimit: MAX_IMAGE_BYTES }, (_req, body, done) => done(null, body));

  const myDriverId = async (req: FastifyRequest) => {
    const r = await pool.query('SELECT id FROM drivers WHERE user_id = $1', [req.auth!.user.id]);
    if (r.rowCount === 0) throw new Fail(404, 'not_found');
    return r.rows[0].id as string;
  };

  /** Same rule as the drivers module: a free driver (no region) is handled only by global grants. */
  const reviewer = async (req: FastifyRequest, driverId: string, code: 'drivers.view' | 'drivers.approve') => {
    const r = await pool.query('SELECT region_id FROM drivers WHERE id = $1', [driverId]);
    if (r.rowCount === 0) throw new Fail(404, 'not_found');
    const regionId = r.rows[0].region_id as string | null;
    const ok = regionId === null ? canGlobal(req.auth!.grants, code) : can(req.auth!.grants, code, { type: 'REGION', id: regionId });
    if (!ok) throw new Fail(403, 'forbidden');
  };

  const sendFile = async (reply: FastifyReply, driverId: string, kind: string) => {
    const r = await pool.query('SELECT content_type, data FROM driver_documents WHERE driver_id = $1 AND kind = $2', [driverId, kind]);
    if (r.rowCount === 0) throw new Fail(404, 'not_found');
    return reply
      .header('Content-Type', r.rows[0].content_type)
      .header('Cache-Control', 'private, no-store')
      .header('X-Content-Type-Options', 'nosniff')
      .send(r.rows[0].data as Buffer);
  };

  // ---------- the driver's own documents ----------
  app.get('/drivers/me/documents', { preHandler: app.authenticate }, async (req, reply) => {
    try {
      const r = await pool.query(`SELECT ${META} FROM driver_documents WHERE driver_id = $1 ORDER BY kind`, [await myDriverId(req)]);
      return { items: (r.rows as DocRow[]).map(docOut) };
    } catch (err) {
      return sendError(reply, err);
    }
  });

  app.put('/drivers/me/documents/:kind', { preHandler: app.authenticate, bodyLimit: MAX_IMAGE_BYTES }, async (req, reply) => {
    const kind = kindSchema.safeParse((req.params as { kind?: string }).kind);
    if (!kind.success) return sendError(reply, new Fail(400, 'invalid_input'));
    const body = req.body;
    if (!Buffer.isBuffer(body)) return sendError(reply, new Fail(400, 'invalid_image'));
    const bad = validateImage(body);
    if (bad) return sendError(reply, new Fail(bad === 'too_large' ? 413 : 400, bad === 'not_an_image' || bad === 'too_small' ? 'invalid_image' : 'image_too_large'));
    try {
      const driverId = await myDriverId(req);
      const type = sniffImage(body)!;
      const r = await pool.query(
        `INSERT INTO driver_documents (driver_id, kind, content_type, size_bytes, data)
         VALUES ($1, $2, $3, $4, $5)
         ON CONFLICT (driver_id, kind) DO UPDATE
           SET content_type = EXCLUDED.content_type, size_bytes = EXCLUDED.size_bytes, data = EXCLUDED.data,
               status = 'PENDING', review_note = NULL, uploaded_at = now(), reviewed_by = NULL, reviewed_at = NULL
         RETURNING ${META}`,
        [driverId, kind.data, type, body.length, body],
      );
      await audit(pool, { userId: req.auth!.user.id, action: 'driver.document_upload', module: 'drivers', recordId: driverId, description: kind.data });
      return docOut(r.rows[0] as DocRow);
    } catch (err) {
      return sendError(reply, err);
    }
  });

  app.get('/drivers/me/documents/:kind/file', { preHandler: app.authenticate }, async (req, reply) => {
    const kind = kindSchema.safeParse((req.params as { kind?: string }).kind);
    if (!kind.success) return sendError(reply, new Fail(400, 'invalid_input'));
    try {
      return await sendFile(reply, await myDriverId(req), kind.data);
    } catch (err) {
      return sendError(reply, err);
    }
  });

  // ---------- reviewers ----------
  app.get('/drivers/:id/documents', { preHandler: app.authenticate }, async (req, reply) => {
    const p = idParam.safeParse(req.params);
    if (!p.success) return sendError(reply, new Fail(400, 'invalid_input'));
    try {
      await reviewer(req, p.data.id, 'drivers.view');
      const r = await pool.query(`SELECT ${META} FROM driver_documents WHERE driver_id = $1 ORDER BY kind`, [p.data.id]);
      return { items: (r.rows as DocRow[]).map(docOut) };
    } catch (err) {
      return sendError(reply, err);
    }
  });

  app.get('/drivers/:id/documents/:kind/file', { preHandler: app.authenticate }, async (req, reply) => {
    const p = idParam.safeParse(req.params);
    const kind = kindSchema.safeParse((req.params as { kind?: string }).kind);
    if (!p.success || !kind.success) return sendError(reply, new Fail(400, 'invalid_input'));
    try {
      await reviewer(req, p.data.id, 'drivers.view');
      return await sendFile(reply, p.data.id, kind.data);
    } catch (err) {
      return sendError(reply, err);
    }
  });

  app.post('/drivers/:id/documents/:kind/review', { preHandler: app.authenticate }, async (req, reply) => {
    const p = idParam.safeParse(req.params);
    const kind = kindSchema.safeParse((req.params as { kind?: string }).kind);
    const b = reviewSchema.safeParse(req.body);
    if (!p.success || !kind.success || !b.success) return sendError(reply, new Fail(400, 'invalid_input'));
    if (b.data.decision === 'REJECT' && (b.data.note ?? '').length < 3) return sendError(reply, new Fail(400, 'note_required'));
    try {
      await reviewer(req, p.data.id, 'drivers.approve');
      const r = await pool.query(
        `UPDATE driver_documents SET status = $3, review_note = $4, reviewed_by = $5, reviewed_at = now()
          WHERE driver_id = $1 AND kind = $2 RETURNING ${META}`,
        [p.data.id, kind.data, b.data.decision === 'APPROVE' ? 'APPROVED' : 'REJECTED', b.data.decision === 'REJECT' ? b.data.note : null, req.auth!.user.id],
      );
      if (r.rowCount === 0) throw new Fail(404, 'not_found');
      await audit(pool, { userId: req.auth!.user.id, action: `driver.document_${b.data.decision.toLowerCase()}`, module: 'drivers', recordId: p.data.id, description: kind.data });
      // a rejected photo means the driver is no longer verified: an approved driver is suspended until it is fixed
      const driverSuspended =
        b.data.decision === 'REJECT'
          ? await suspendDriver(pool, p.data.id, `مدرک رد شد (${DOC_LABEL[kind.data]}): ${b.data.note}`, { actorUserId: req.auth!.user.id })
          : false;
      return { ...docOut(r.rows[0] as DocRow), driverSuspended };
    } catch (err) {
      return sendError(reply, err);
    }
  });
};
