import type { FastifyPluginAsync, FastifyReply, FastifyRequest } from 'fastify';
import type { Pool, PoolClient } from 'pg';
import { z } from 'zod';
import { audit } from '../core/auth.js';
import { allowedScopeIds, can, canGlobal } from '../core/authz.js';
import { unapprovedKinds } from './documentRules.js';
import { isDateValid, isExpired, nextStatus, normalizePlate, todayIso, type DriverAction, type DriverStatus } from './rules.js';

const MAX_VEHICLES = 5;

const messages: Record<string, string> = {
  invalid_input: 'اطلاعات واردشده معتبر نیست',
  not_found: 'مورد یافت نشد',
  forbidden: 'دسترسی لازم را ندارید',
  already_applied: 'قبلاً درخواست راننده‌شدن ثبت شده است',
  region_invalid: 'منطقهٔ انتخاب‌شده معتبر یا فعال نیست',
  license_expired: 'گواهینامه منقضی است',
  documents_not_approved: 'تصویر گواهینامه، کارت خودرو و بیمه باید بارگذاری و تأیید شده باشد',
  document_expired: 'مدرک خودرو (کارت یا بیمه) منقضی است',
  driver_not_active: 'پروندهٔ راننده امکان این کار را نمی‌دهد',
  driver_not_approved: 'راننده هنوز تأیید نشده است',
  plate_taken: 'این پلاک قبلاً ثبت شده است',
  vehicle_limit: 'سقف تعداد خودرو پر شده است',
  invalid_transition: 'در وضعیت فعلی این اقدام ممکن نیست',
};

class Fail extends Error {
  constructor(
    public status: number,
    public code: string,
  ) {
    super(code);
  }
}

function sendError(reply: FastifyReply, err: unknown) {
  if (err instanceof Fail) return reply.code(err.status).send({ error: err.code, message: messages[err.code] ?? err.code });
  throw err;
}

async function withTx<T>(pool: Pool, fn: (c: PoolClient) => Promise<T>): Promise<T> {
  const c = await pool.connect();
  try {
    await c.query('BEGIN');
    const out = await fn(c);
    await c.query('COMMIT');
    return out;
  } catch (err) {
    await c.query('ROLLBACK').catch(() => undefined);
    throw err;
  } finally {
    c.release();
  }
}

const uuid = z.string().uuid();
const dateStr = z.string().refine(isDateValid);
const idParam = z.object({ id: uuid });
const vehicleParam = z.object({ vid: uuid });
const applySchema = z.object({
  licenseNumber: z.string().trim().min(4).max(30),
  licenseExpiresOn: dateStr,
  regionId: uuid.optional(),
});
const vehicleSchema = z.object({
  plate: z.string().trim().min(4).max(20),
  brand: z.string().trim().min(1).max(40),
  model: z.string().trim().min(1).max(40),
  color: z.string().trim().max(30).optional(),
  year: z.number().int().min(1980).max(2100).optional(),
  cardExpiresOn: dateStr,
  insuranceExpiresOn: dateStr,
});
const reasonSchema = z.object({ reason: z.string().trim().min(3).max(300) });
const listQuery = z.object({
  status: z.enum(['PENDING', 'APPROVED', 'REJECTED', 'SUSPENDED']).optional(),
  regionId: uuid.optional(),
  limit: z.coerce.number().int().min(1).max(100).default(50),
});

const driverCols = `d.id, d.user_id, d.region_id, d.status, d.license_number,
  to_char(d.license_expires_on, 'YYYY-MM-DD') AS license_expires_on,
  d.reject_reason, d.reviewed_at, d.created_at`;
const vehicleCols = `v.id, v.driver_id, v.plate, v.brand, v.model, v.color, v.year,
  to_char(v.card_expires_on, 'YYYY-MM-DD') AS card_expires_on,
  to_char(v.insurance_expires_on, 'YYYY-MM-DD') AS insurance_expires_on,
  v.is_active, v.status, v.created_at`;

type DriverRow = {
  id: string;
  user_id: string;
  region_id: string | null;
  status: DriverStatus;
  license_number: string;
  license_expires_on: string;
  reject_reason: string | null;
  reviewed_at: Date | null;
  created_at: Date;
  full_name?: string;
  mobile?: string;
};
type VehicleRow = {
  id: string;
  driver_id: string;
  plate: string;
  brand: string;
  model: string;
  color: string | null;
  year: number | null;
  card_expires_on: string;
  insurance_expires_on: string;
  is_active: boolean;
  status: string;
  created_at: Date;
};

const vehicleOut = (v: VehicleRow) => ({
  id: v.id,
  plate: v.plate,
  brand: v.brand,
  model: v.model,
  color: v.color,
  year: v.year,
  cardExpiresOn: v.card_expires_on,
  insuranceExpiresOn: v.insurance_expires_on,
  isActive: v.is_active,
  status: v.status,
  createdAt: v.created_at,
});
const driverOut = (d: DriverRow, vehicles?: VehicleRow[]) => ({
  id: d.id,
  userId: d.user_id,
  regionId: d.region_id,
  status: d.status,
  licenseNumber: d.license_number,
  licenseExpiresOn: d.license_expires_on,
  rejectReason: d.reject_reason,
  reviewedAt: d.reviewed_at,
  createdAt: d.created_at,
  ...(d.full_name !== undefined ? { fullName: d.full_name, mobile: d.mobile } : {}),
  ...(vehicles ? { vehicles: vehicles.map(vehicleOut) } : {}),
});

export const driverRoutes: FastifyPluginAsync<{ pool: Pool }> = async (app, { pool }) => {
  /** A free driver (no region) is managed only by GLOBAL grants; a regional one also by that region's manager. */
  const driverCan = (req: FastifyRequest, code: string, regionId: string | null) =>
    regionId === null ? canGlobal(req.auth!.grants, code) : can(req.auth!.grants, code, { type: 'REGION', id: regionId });

  async function myDriver(req: FastifyRequest): Promise<DriverRow> {
    const r = await pool.query(`SELECT ${driverCols} FROM drivers d WHERE d.user_id = $1`, [req.auth!.user.id]);
    if (r.rowCount === 0) throw new Fail(404, 'not_found');
    return r.rows[0] as DriverRow;
  }
  async function vehiclesOf(driverId: string): Promise<VehicleRow[]> {
    const r = await pool.query(
      `SELECT ${vehicleCols} FROM vehicles v WHERE v.driver_id = $1 AND v.status = 'ACTIVE' ORDER BY v.created_at`,
      [driverId],
    );
    return r.rows as VehicleRow[];
  }

  // Any signed-in user may pick an active region when applying (the regions list itself is permission-gated).
  app.get('/drivers/regions', { preHandler: app.authenticate }, async () => {
    const r = await pool.query(`SELECT id, name FROM regions WHERE status = 'ACTIVE' ORDER BY name`);
    return { items: r.rows as { id: string; name: string }[] };
  });

  // ---------- the driver's own profile ----------
  app.post('/drivers/apply', { preHandler: app.authenticate }, async (req, reply) => {
    const body = applySchema.safeParse(req.body);
    if (!body.success) return sendError(reply, new Fail(400, 'invalid_input'));
    const b = body.data;
    try {
      if (isExpired(b.licenseExpiresOn, todayIso())) throw new Fail(400, 'license_expired');
      if (b.regionId) {
        const rg = await pool.query(`SELECT 1 FROM regions WHERE id = $1 AND status = 'ACTIVE'`, [b.regionId]);
        if (rg.rowCount === 0) throw new Fail(400, 'region_invalid');
      }
      const userId = req.auth!.user.id;
      const existing = await pool.query('SELECT status FROM drivers WHERE user_id = $1', [userId]);
      let id: string;
      if (existing.rowCount === 0) {
        const ins = await pool.query(
          `INSERT INTO drivers (user_id, region_id, license_number, license_expires_on)
           VALUES ($1, $2, $3, $4) RETURNING id`,
          [userId, b.regionId ?? null, b.licenseNumber, b.licenseExpiresOn],
        );
        id = ins.rows[0].id as string;
      } else if (existing.rows[0].status === 'REJECTED') {
        const upd = await pool.query(
          `UPDATE drivers SET region_id = $2, license_number = $3, license_expires_on = $4,
                  status = 'PENDING', reject_reason = NULL, reviewed_by = NULL, reviewed_at = NULL
            WHERE user_id = $1 RETURNING id`,
          [userId, b.regionId ?? null, b.licenseNumber, b.licenseExpiresOn],
        );
        id = upd.rows[0].id as string;
      } else {
        throw new Fail(409, 'already_applied');
      }
      await audit(pool, { userId, action: 'driver.apply', module: 'drivers', recordId: id });
      return reply.code(201).send(driverOut(await myDriver(req), []));
    } catch (err) {
      if ((err as { code?: string }).code === '23505') return sendError(reply, new Fail(409, 'already_applied'));
      return sendError(reply, err);
    }
  });

  app.get('/drivers/me', { preHandler: app.authenticate }, async (req, reply) => {
    try {
      const d = await myDriver(req);
      return driverOut(d, await vehiclesOf(d.id));
    } catch (err) {
      return sendError(reply, err);
    }
  });

  app.post('/drivers/me/vehicles', { preHandler: app.authenticate }, async (req, reply) => {
    const body = vehicleSchema.safeParse(req.body);
    if (!body.success) return sendError(reply, new Fail(400, 'invalid_input'));
    const b = body.data;
    try {
      const d = await myDriver(req);
      if (d.status !== 'PENDING' && d.status !== 'APPROVED') throw new Fail(403, 'driver_not_active');
      const today = todayIso();
      if (isExpired(b.cardExpiresOn, today) || isExpired(b.insuranceExpiresOn, today)) throw new Fail(400, 'document_expired');
      const cnt = await pool.query(`SELECT count(*)::int AS n FROM vehicles WHERE driver_id = $1 AND status = 'ACTIVE'`, [d.id]);
      if ((cnt.rows[0].n as number) >= MAX_VEHICLES) throw new Fail(409, 'vehicle_limit');
      const ins = await pool.query(
        `INSERT INTO vehicles (driver_id, plate, brand, model, color, year, card_expires_on, insurance_expires_on)
         VALUES ($1, $2, $3, $4, $5, $6, $7, $8) RETURNING id`,
        [d.id, normalizePlate(b.plate), b.brand, b.model, b.color ?? null, b.year ?? null, b.cardExpiresOn, b.insuranceExpiresOn],
      );
      const v = await pool.query(`SELECT ${vehicleCols} FROM vehicles v WHERE v.id = $1`, [ins.rows[0].id]);
      await audit(pool, { userId: req.auth!.user.id, action: 'vehicle.add', module: 'drivers', recordId: ins.rows[0].id as string });
      return reply.code(201).send(vehicleOut(v.rows[0] as VehicleRow));
    } catch (err) {
      if ((err as { code?: string }).code === '23505') return sendError(reply, new Fail(409, 'plate_taken'));
      return sendError(reply, err);
    }
  });

  app.post('/drivers/me/vehicles/:vid/activate', { preHandler: app.authenticate }, async (req, reply) => {
    const p = vehicleParam.safeParse(req.params);
    if (!p.success) return sendError(reply, new Fail(400, 'invalid_input'));
    try {
      const d = await myDriver(req);
      if (d.status !== 'APPROVED') throw new Fail(403, 'driver_not_approved');
      const out = await withTx(pool, async (c) => {
        const r = await c.query(
          `SELECT ${vehicleCols} FROM vehicles v WHERE v.id = $1 AND v.driver_id = $2 AND v.status = 'ACTIVE' FOR UPDATE`,
          [p.data.vid, d.id],
        );
        if (r.rowCount === 0) throw new Fail(404, 'not_found');
        const v = r.rows[0] as VehicleRow;
        const today = todayIso();
        if (isExpired(v.card_expires_on, today) || isExpired(v.insurance_expires_on, today)) throw new Fail(409, 'document_expired');
        await c.query('UPDATE vehicles SET is_active = false WHERE driver_id = $1 AND is_active', [d.id]);
        await c.query('UPDATE vehicles SET is_active = true WHERE id = $1', [v.id]);
        return { ...v, is_active: true };
      });
      await audit(pool, { userId: req.auth!.user.id, action: 'vehicle.activate', module: 'drivers', recordId: out.id });
      return vehicleOut(out);
    } catch (err) {
      return sendError(reply, err);
    }
  });

  app.delete('/drivers/me/vehicles/:vid', { preHandler: app.authenticate }, async (req, reply) => {
    const p = vehicleParam.safeParse(req.params);
    if (!p.success) return sendError(reply, new Fail(400, 'invalid_input'));
    try {
      const d = await myDriver(req);
      const r = await pool.query(
        `UPDATE vehicles SET status = 'ARCHIVED', is_active = false
          WHERE id = $1 AND driver_id = $2 AND status = 'ACTIVE' RETURNING id`,
        [p.data.vid, d.id],
      );
      if (r.rowCount === 0) throw new Fail(404, 'not_found');
      await audit(pool, { userId: req.auth!.user.id, action: 'vehicle.archive', module: 'drivers', recordId: p.data.vid });
      return reply.code(204).send();
    } catch (err) {
      return sendError(reply, err);
    }
  });

  // ---------- review by managers ----------
  app.get('/drivers', { preHandler: app.authenticate }, async (req, reply) => {
    const q = listQuery.safeParse(req.query);
    if (!q.success) return sendError(reply, new Fail(400, 'invalid_input'));
    const allowed = allowedScopeIds(req.auth!.grants, 'drivers.view', 'REGION');
    if (allowed !== 'ALL' && allowed.length === 0) return sendError(reply, new Fail(403, 'forbidden'));
    if (q.data.regionId && allowed !== 'ALL' && !allowed.includes(q.data.regionId)) return sendError(reply, new Fail(403, 'forbidden'));

    const where: string[] = [];
    const args: unknown[] = [];
    if (allowed !== 'ALL') {
      args.push(allowed);
      where.push(`d.region_id = ANY($${args.length}::uuid[])`);
    }
    if (q.data.status) {
      args.push(q.data.status);
      where.push(`d.status = $${args.length}`);
    }
    if (q.data.regionId) {
      args.push(q.data.regionId);
      where.push(`d.region_id = $${args.length}`);
    }
    args.push(q.data.limit);
    const r = await pool.query(
      `SELECT ${driverCols}, u.full_name, u.mobile
         FROM drivers d JOIN users u ON u.id = d.user_id
        ${where.length ? 'WHERE ' + where.join(' AND ') : ''}
        ORDER BY d.created_at DESC LIMIT $${args.length}`,
      args,
    );
    return { items: (r.rows as DriverRow[]).map((d) => driverOut(d)) };
  });

  app.get('/drivers/:id', { preHandler: app.authenticate }, async (req, reply) => {
    const p = idParam.safeParse(req.params);
    if (!p.success) return sendError(reply, new Fail(400, 'invalid_input'));
    const r = await pool.query(
      `SELECT ${driverCols}, u.full_name, u.mobile FROM drivers d JOIN users u ON u.id = d.user_id WHERE d.id = $1`,
      [p.data.id],
    );
    if (r.rowCount === 0) return sendError(reply, new Fail(404, 'not_found'));
    const d = r.rows[0] as DriverRow;
    if (!driverCan(req, 'drivers.view', d.region_id)) return sendError(reply, new Fail(403, 'forbidden'));
    return driverOut(d, await vehiclesOf(d.id));
  });

  const review = (action: DriverAction) => async (req: FastifyRequest, reply: FastifyReply) => {
    const p = idParam.safeParse(req.params);
    const needsReason = action !== 'approve';
    const body = needsReason ? reasonSchema.safeParse(req.body) : { success: true as const, data: { reason: undefined } };
    if (!p.success || !body.success) return sendError(reply, new Fail(400, 'invalid_input'));
    const reason = body.data.reason ?? null;
    try {
      const out = await withTx(pool, async (c) => {
        const r = await c.query(`SELECT ${driverCols} FROM drivers d WHERE d.id = $1 FOR UPDATE`, [p.data.id]);
        if (r.rowCount === 0) throw new Fail(404, 'not_found');
        const d = r.rows[0] as DriverRow;
        if (!driverCan(req, 'drivers.approve', d.region_id)) throw new Fail(403, 'forbidden');
        const to = nextStatus(d.status, action);
        if (!to) throw new Fail(409, 'invalid_transition');
        if (action === 'approve' && isExpired(d.license_expires_on, todayIso())) throw new Fail(409, 'license_expired');
        if (action === 'approve') {
          const docs = await c.query('SELECT kind, status FROM driver_documents WHERE driver_id = $1', [d.id]);
          if (unapprovedKinds(docs.rows as { kind: string; status: string }[]).length > 0) throw new Fail(409, 'documents_not_approved');
        }

        await c.query(
          `UPDATE drivers SET status = $2, reject_reason = $3, reviewed_by = $4, reviewed_at = now() WHERE id = $1`,
          [d.id, to, action === 'approve' ? null : reason, req.auth!.user.id],
        );
        if (action === 'approve') {
          await c.query(
            `INSERT INTO user_roles (user_id, role_id, assigned_by)
             SELECT $1::uuid, r.id, $2::uuid FROM roles r
              WHERE r.code = 'DRIVER' AND r.status = 'ACTIVE'
                AND NOT EXISTS (SELECT 1 FROM user_roles ur
                                 WHERE ur.user_id = $1::uuid AND ur.role_id = r.id
                                   AND ur.scope_type = 'GLOBAL' AND ur.status = 'ACTIVE')`,
            [d.user_id, req.auth!.user.id],
          );
        } else {
          await c.query(
            `UPDATE user_roles SET status = 'REVOKED'
              WHERE user_id = $1 AND status = 'ACTIVE' AND role_id = (SELECT id FROM roles WHERE code = 'DRIVER')`,
            [d.user_id],
          );
          await c.query('UPDATE vehicles SET is_active = false WHERE driver_id = $1 AND is_active', [d.id]);
        }
        const fresh = await c.query(`SELECT ${driverCols} FROM drivers d WHERE d.id = $1`, [d.id]);
        return fresh.rows[0] as DriverRow;
      });
      await audit(pool, {
        userId: req.auth!.user.id,
        action: `driver.${action}`,
        module: 'drivers',
        recordId: out.id,
        ...(reason ? { description: reason } : {}),
      });
      return driverOut(out);
    } catch (err) {
      return sendError(reply, err);
    }
  };

  app.post('/drivers/:id/approve', { preHandler: app.authenticate }, review('approve'));
  app.post('/drivers/:id/reject', { preHandler: app.authenticate }, review('reject'));
  app.post('/drivers/:id/suspend', { preHandler: app.authenticate }, review('suspend'));
};
