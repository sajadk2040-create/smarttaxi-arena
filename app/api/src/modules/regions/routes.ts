import type { FastifyPluginAsync, FastifyReply, FastifyRequest } from 'fastify';
import type { Pool, PoolClient } from 'pg';
import { z } from 'zod';
import { audit } from '../core/auth.js';
import { allowedScopeIds, can } from '../core/authz.js';

const MAX_POINTS = 20000;

const messages: Record<string, string> = {
  invalid_input: 'اطلاعات واردشده معتبر نیست',
  not_found: 'مورد یافت نشد',
  forbidden: 'دسترسی لازم را ندارید',
  region_code_taken: 'این کد منطقه قبلاً ثبت شده است',
  region_inactive: 'منطقه غیرفعال است',
  geometry_invalid: 'محدودهٔ جغرافیایی معتبر نیست',
  not_draft: 'فقط پیش‌نویس قابل ویرایش یا انتشار است',
  already_archived: 'این محدوده قبلاً بایگانی شده است',
  boundary_conflict: 'با یک محدودهٔ فعال دیگر همین منطقه تداخل زمانی دارد',
  date_in_past: 'تاریخ شروع نباید در گذشته باشد',
  already_manager: 'این کاربر قبلاً مدیر این منطقه است',
  user_not_found: 'کاربر فعال پیدا نشد',
};

class Fail extends Error {
  constructor(
    public status: number,
    public code: string,
    public detail?: string,
  ) {
    super(code);
  }
}

function sendError(reply: FastifyReply, err: unknown) {
  if (err instanceof Fail) {
    return reply.code(err.status).send({ error: err.code, message: messages[err.code] ?? err.code, detail: err.detail });
  }
  const pgCode = (err as { code?: string }).code;
  if (pgCode === '23P01') {
    return reply.code(409).send({ error: 'boundary_conflict', message: messages.boundary_conflict });
  }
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
const idParam = z.object({ id: uuid });
const boundaryParam = z.object({ bid: uuid });
const managerParam = z.object({ id: uuid, userId: uuid });

const colorRe = /^#[0-9A-Fa-f]{6}$/;
const createRegionSchema = z.object({
  code: z
    .string()
    .transform((s) => s.trim().toUpperCase())
    .pipe(z.string().regex(/^[A-Z0-9_]{2,40}$/)),
  name: z.string().trim().min(2).max(120),
  description: z.string().trim().max(500).optional(),
  color: z.string().regex(colorRe).optional(),
});
const patchRegionSchema = z.object({
  name: z.string().trim().min(2).max(120).optional(),
  description: z.string().trim().max(500).optional(),
  color: z.string().regex(colorRe).optional(),
  status: z.enum(['ACTIVE', 'INACTIVE']).optional(),
});
const geometrySchema = z
  .object({
    type: z.enum(['Polygon', 'MultiPolygon']),
    coordinates: z.array(z.unknown()).min(1),
  })
  .strict();
const draftSchema = z.object({ name: z.string().trim().min(2).max(200), geometry: geometrySchema });
const draftPatchSchema = z.object({
  name: z.string().trim().min(2).max(200).optional(),
  geometry: geometrySchema.optional(),
});
const publishSchema = z.object({ effectiveFrom: z.string().datetime({ offset: true }).optional() });
const archiveSchema = z.object({ reason: z.string().trim().max(300).optional() });
const listBoundariesQuery = z.object({ includeGeometry: z.enum(['true', 'false']).default('false') });
const resolveQuery = z.object({
  lat: z.coerce.number().min(-90).max(90),
  lng: z.coerce.number().min(-180).max(180),
});
const managerBody = z.object({ userId: uuid });

type RegionRow = {
  id: string;
  code: string;
  name: string;
  description: string | null;
  display_color: string;
  status: string;
  created_at: Date;
  updated_at: Date;
};
const regionOut = (r: RegionRow) => ({
  id: r.id,
  code: r.code,
  name: r.name,
  description: r.description,
  color: r.display_color,
  status: r.status,
  createdAt: r.created_at,
  updatedAt: r.updated_at,
});

const boundaryCols = `b.id, b.region_id, b.name, b.version, b.status, b.geometry_hash,
  b.effective_from, b.effective_to, b.created_at, ST_NPoints(b.geom) AS points`;
type BoundaryRow = {
  id: string;
  region_id: string;
  name: string;
  version: number;
  status: string;
  geometry_hash: string;
  effective_from: Date | null;
  effective_to: Date | null;
  created_at: Date;
  points: number;
  geometry?: unknown;
};
const boundaryOut = (b: BoundaryRow) => ({
  id: b.id,
  regionId: b.region_id,
  name: b.name,
  version: b.version,
  status: b.status,
  geometryHash: b.geometry_hash,
  effectiveFrom: b.effective_from,
  effectiveTo: b.effective_to,
  createdAt: b.created_at,
  points: b.points,
  ...(b.geometry !== undefined ? { geometry: b.geometry } : {}),
});

/** Returns null when valid, otherwise a short reason. */
async function checkGeometry(pool: Pool, geometry: object): Promise<string | null> {
  try {
    const r = await pool.query(
      `SELECT ST_IsValid(g) AS valid, ST_IsValidReason(g) AS reason, ST_NPoints(g) AS n,
              (ST_XMin(g) >= -180 AND ST_XMax(g) <= 180 AND ST_YMin(g) >= -90 AND ST_YMax(g) <= 90) AS in_range
         FROM (SELECT ST_SetSRID(ST_GeomFromGeoJSON($1::text), 4326) AS g) s`,
      [JSON.stringify(geometry)],
    );
    const row = r.rows[0];
    if (!row.valid) return String(row.reason);
    if (!row.in_range) return 'coordinates out of range';
    if (row.n > MAX_POINTS) return 'too many points';
    return null;
  } catch {
    return 'malformed geometry';
  }
}

const geomExpr = `ST_Multi(ST_SetSRID(ST_GeomFromGeoJSON($GEOJSON::text), 4326))`;

export const regionRoutes: FastifyPluginAsync<{ pool: Pool }> = async (app, { pool }) => {
  const regionCan = (req: FastifyRequest, code: string, regionId: string) =>
    can(req.auth!.grants, code, { type: 'REGION', id: regionId });

  async function boundaryRegionId(boundaryId: string): Promise<string> {
    const r = await pool.query('SELECT region_id FROM region_boundaries WHERE id = $1', [boundaryId]);
    if (r.rowCount === 0) throw new Fail(404, 'not_found');
    return r.rows[0].region_id as string;
  }

  async function requireRegion(regionId: string): Promise<RegionRow> {
    const r = await pool.query('SELECT * FROM regions WHERE id = $1', [regionId]);
    if (r.rowCount === 0) throw new Fail(404, 'not_found');
    return r.rows[0] as RegionRow;
  }

  // ---------- regions ----------
  app.get('/regions', { preHandler: app.authenticate }, async (req, reply) => {
    const allowed = allowedScopeIds(req.auth!.grants, 'regions.view', 'REGION');
    if (allowed !== 'ALL' && allowed.length === 0) {
      return reply.code(403).send({ error: 'forbidden', message: messages.forbidden });
    }
    const r =
      allowed === 'ALL'
        ? await pool.query('SELECT * FROM regions ORDER BY name')
        : await pool.query('SELECT * FROM regions WHERE id = ANY($1::uuid[]) ORDER BY name', [allowed]);
    return { items: (r.rows as RegionRow[]).map(regionOut) };
  });

  app.post('/regions', { preHandler: app.requirePerm('regions.create', { global: true }) }, async (req, reply) => {
    const body = createRegionSchema.safeParse(req.body);
    if (!body.success) return sendError(reply, new Fail(400, 'invalid_input'));
    try {
      const r = await pool.query(
        `INSERT INTO regions (code, name, description, display_color)
         VALUES ($1, $2, $3, COALESCE($4, '#2563EB')) RETURNING *`,
        [body.data.code, body.data.name, body.data.description ?? null, body.data.color ?? null],
      );
      const region = regionOut(r.rows[0]);
      await audit(pool, { userId: req.auth!.user.id, action: 'region.create', module: 'regions', recordId: region.id });
      return reply.code(201).send(region);
    } catch (err) {
      if ((err as { code?: string }).code === '23505') return sendError(reply, new Fail(409, 'region_code_taken'));
      throw err;
    }
  });

  // Registered before /regions/:id so the static path wins.
  app.get('/regions/resolve', { preHandler: app.authenticate }, async (req, reply) => {
    const q = resolveQuery.safeParse(req.query);
    if (!q.success) return sendError(reply, new Fail(400, 'invalid_input'));
    const r = await pool.query(
      `SELECT DISTINCT r.id, r.code, r.name
         FROM region_boundaries b JOIN regions r ON r.id = b.region_id
        WHERE b.status = 'ACTIVE' AND r.status = 'ACTIVE'
          AND tstzrange(b.effective_from, b.effective_to) @> now()
          AND ST_Covers(b.geom, ST_SetSRID(ST_MakePoint($1, $2), 4326))
        ORDER BY r.code`,
      [q.data.lng, q.data.lat],
    );
    return { regions: r.rows };
  });

  app.get('/regions/:id', { preHandler: app.authenticate }, async (req, reply) => {
    const p = idParam.safeParse(req.params);
    if (!p.success) return sendError(reply, new Fail(400, 'invalid_input'));
    if (!regionCan(req, 'regions.view', p.data.id)) return sendError(reply, new Fail(403, 'forbidden'));
    try {
      return regionOut(await requireRegion(p.data.id));
    } catch (err) {
      return sendError(reply, err);
    }
  });

  app.patch('/regions/:id', { preHandler: app.authenticate }, async (req, reply) => {
    const p = idParam.safeParse(req.params);
    const body = patchRegionSchema.safeParse(req.body);
    if (!p.success || !body.success || Object.keys(body.data).length === 0) {
      return sendError(reply, new Fail(400, 'invalid_input'));
    }
    if (!regionCan(req, 'regions.update', p.data.id)) return sendError(reply, new Fail(403, 'forbidden'));
    const d = body.data;
    const r = await pool.query(
      `UPDATE regions SET name = COALESCE($2, name), description = COALESCE($3, description),
              display_color = COALESCE($4, display_color), status = COALESCE($5, status)
        WHERE id = $1 RETURNING *`,
      [p.data.id, d.name ?? null, d.description ?? null, d.color ?? null, d.status ?? null],
    );
    if (r.rowCount === 0) return sendError(reply, new Fail(404, 'not_found'));
    await audit(pool, {
      userId: req.auth!.user.id,
      action: 'region.update',
      module: 'regions',
      recordId: p.data.id,
      metadata: d,
    });
    return regionOut(r.rows[0]);
  });

  // ---------- region managers (role REGION_MANAGER in REGION scope) ----------
  app.get('/regions/:id/managers', { preHandler: app.authenticate }, async (req, reply) => {
    const p = idParam.safeParse(req.params);
    if (!p.success) return sendError(reply, new Fail(400, 'invalid_input'));
    if (!regionCan(req, 'regions.view', p.data.id)) return sendError(reply, new Fail(403, 'forbidden'));
    const r = await pool.query(
      `SELECT u.id, u.full_name, u.mobile, ur.assigned_at
         FROM user_roles ur
         JOIN users u ON u.id = ur.user_id
         JOIN roles ro ON ro.id = ur.role_id
        WHERE ro.code = 'REGION_MANAGER' AND ur.scope_type = 'REGION' AND ur.scope_id = $1
          AND ur.status = 'ACTIVE'
        ORDER BY ur.assigned_at`,
      [p.data.id],
    );
    return {
      items: r.rows.map((row) => ({
        userId: row.id,
        fullName: row.full_name,
        mobile: row.mobile,
        assignedAt: row.assigned_at,
      })),
    };
  });

  app.post('/regions/:id/managers', { preHandler: app.requirePerm('regions.update', { global: true }) }, async (req, reply) => {
    const p = idParam.safeParse(req.params);
    const body = managerBody.safeParse(req.body);
    if (!p.success || !body.success) return sendError(reply, new Fail(400, 'invalid_input'));
    try {
      await requireRegion(p.data.id);
      const r = await pool.query(
        `INSERT INTO user_roles (user_id, role_id, scope_type, scope_id, assigned_by)
         SELECT u.id, ro.id, 'REGION', $2, $3
           FROM users u, roles ro
          WHERE u.id = $1 AND u.status = 'ACTIVE' AND ro.code = 'REGION_MANAGER'`,
        [body.data.userId, p.data.id, req.auth!.user.id],
      );
      if (r.rowCount === 0) throw new Fail(404, 'user_not_found');
      await audit(pool, {
        userId: req.auth!.user.id,
        action: 'region.manager.add',
        module: 'regions',
        recordId: p.data.id,
        metadata: { managerUserId: body.data.userId },
      });
      return reply.code(201).send({ regionId: p.data.id, userId: body.data.userId });
    } catch (err) {
      if ((err as { code?: string }).code === '23505') return sendError(reply, new Fail(409, 'already_manager'));
      return sendError(reply, err);
    }
  });

  app.delete('/regions/:id/managers/:userId', { preHandler: app.requirePerm('regions.update', { global: true }) }, async (req, reply) => {
    const p = managerParam.safeParse(req.params);
    if (!p.success) return sendError(reply, new Fail(400, 'invalid_input'));
    const r = await pool.query(
      `UPDATE user_roles SET status = 'REVOKED'
        WHERE user_id = $1 AND scope_type = 'REGION' AND scope_id = $2 AND status = 'ACTIVE'
          AND role_id = (SELECT id FROM roles WHERE code = 'REGION_MANAGER')`,
      [p.data.userId, p.data.id],
    );
    if (r.rowCount === 0) return sendError(reply, new Fail(404, 'not_found'));
    await audit(pool, {
      userId: req.auth!.user.id,
      action: 'region.manager.remove',
      module: 'regions',
      recordId: p.data.id,
      metadata: { managerUserId: p.data.userId },
    });
    return reply.code(204).send();
  });

  // ---------- boundaries ----------
  app.get('/regions/:id/boundaries', { preHandler: app.authenticate }, async (req, reply) => {
    const p = idParam.safeParse(req.params);
    const q = listBoundariesQuery.safeParse(req.query);
    if (!p.success || !q.success) return sendError(reply, new Fail(400, 'invalid_input'));
    if (!regionCan(req, 'boundaries.view', p.data.id)) return sendError(reply, new Fail(403, 'forbidden'));
    const geomCol = q.data.includeGeometry === 'true' ? ', ST_AsGeoJSON(b.geom)::json AS geometry' : '';
    const r = await pool.query(
      `SELECT ${boundaryCols}${geomCol} FROM region_boundaries b WHERE b.region_id = $1 ORDER BY b.version DESC`,
      [p.data.id],
    );
    return { items: (r.rows as BoundaryRow[]).map(boundaryOut) };
  });

  app.post('/regions/:id/boundaries', { preHandler: app.authenticate }, async (req, reply) => {
    const p = idParam.safeParse(req.params);
    const body = draftSchema.safeParse(req.body);
    if (!p.success || !body.success) return sendError(reply, new Fail(400, 'invalid_input'));
    if (!regionCan(req, 'boundaries.edit', p.data.id)) return sendError(reply, new Fail(403, 'forbidden'));
    try {
      const bad = await checkGeometry(pool, body.data.geometry);
      if (bad) throw new Fail(400, 'geometry_invalid', bad);

      const row = await withTx(pool, async (c) => {
        const reg = await c.query('SELECT status FROM regions WHERE id = $1 FOR UPDATE', [p.data.id]);
        if (reg.rowCount === 0) throw new Fail(404, 'not_found');
        if (reg.rows[0].status !== 'ACTIVE') throw new Fail(409, 'region_inactive');
        const v = await c.query(
          'SELECT COALESCE(MAX(version), 0) + 1 AS v FROM region_boundaries WHERE region_id = $1',
          [p.data.id],
        );
        const ins = await c.query(
          `WITH g AS (SELECT ${geomExpr.replace('$GEOJSON', '$5')} AS geom)
           INSERT INTO region_boundaries (region_id, name, version, geom, geometry_hash, created_by)
           SELECT $1, $2, $3, g.geom, encode(sha256(ST_AsBinary(g.geom)), 'hex'), $4 FROM g
           RETURNING id`,
          [p.data.id, body.data.name, v.rows[0].v, req.auth!.user.id, JSON.stringify(body.data.geometry)],
        );
        const out = await c.query(`SELECT ${boundaryCols} FROM region_boundaries b WHERE b.id = $1`, [ins.rows[0].id]);
        return out.rows[0] as BoundaryRow;
      });
      await audit(pool, { userId: req.auth!.user.id, action: 'boundary.draft', module: 'regions', recordId: row.id });
      return reply.code(201).send(boundaryOut(row));
    } catch (err) {
      return sendError(reply, err);
    }
  });

  app.put('/boundaries/:bid', { preHandler: app.authenticate }, async (req, reply) => {
    const p = boundaryParam.safeParse(req.params);
    const body = draftPatchSchema.safeParse(req.body);
    if (!p.success || !body.success || Object.keys(body.data).length === 0) {
      return sendError(reply, new Fail(400, 'invalid_input'));
    }
    try {
      const regionId = await boundaryRegionId(p.data.bid);
      if (!regionCan(req, 'boundaries.edit', regionId)) throw new Fail(403, 'forbidden');
      if (body.data.geometry) {
        const bad = await checkGeometry(pool, body.data.geometry);
        if (bad) throw new Fail(400, 'geometry_invalid', bad);
      }
      const geojson = body.data.geometry ? JSON.stringify(body.data.geometry) : null;
      const r = await pool.query(
        `WITH g AS (SELECT CASE WHEN $3::text IS NULL THEN NULL
                                ELSE ST_Multi(ST_SetSRID(ST_GeomFromGeoJSON($3::text), 4326)) END AS geom)
         UPDATE region_boundaries b
            SET name = COALESCE($2, b.name),
                geom = COALESCE(g.geom, b.geom),
                geometry_hash = CASE WHEN g.geom IS NULL THEN b.geometry_hash
                                     ELSE encode(sha256(ST_AsBinary(g.geom)), 'hex') END
           FROM g
          WHERE b.id = $1 AND b.status = 'DRAFT'
          RETURNING b.id`,
        [p.data.bid, body.data.name ?? null, geojson],
      );
      if (r.rowCount === 0) throw new Fail(409, 'not_draft');
      const out = await pool.query(`SELECT ${boundaryCols} FROM region_boundaries b WHERE b.id = $1`, [p.data.bid]);
      await audit(pool, { userId: req.auth!.user.id, action: 'boundary.update', module: 'regions', recordId: p.data.bid });
      return boundaryOut(out.rows[0]);
    } catch (err) {
      return sendError(reply, err);
    }
  });

  app.post('/boundaries/:bid/publish', { preHandler: app.authenticate }, async (req, reply) => {
    const p = boundaryParam.safeParse(req.params);
    const body = publishSchema.safeParse(req.body ?? {});
    if (!p.success || !body.success) return sendError(reply, new Fail(400, 'invalid_input'));
    try {
      const regionId = await boundaryRegionId(p.data.bid);
      if (!regionCan(req, 'boundaries.publish', regionId)) throw new Fail(403, 'forbidden');

      const now = new Date();
      const requested = body.data.effectiveFrom ? new Date(body.data.effectiveFrom) : undefined;
      if (requested && requested.getTime() < now.getTime() - 5 * 60_000) throw new Fail(400, 'date_in_past');
      const start = requested && requested.getTime() > now.getTime() ? requested : now;

      const row = await withTx(pool, async (c) => {
        const reg = await c.query('SELECT status FROM regions WHERE id = $1 FOR UPDATE', [regionId]);
        if (reg.rows[0].status !== 'ACTIVE') throw new Fail(409, 'region_inactive');
        const b = await c.query('SELECT status FROM region_boundaries WHERE id = $1 FOR UPDATE', [p.data.bid]);
        if (b.rows[0].status !== 'DRAFT') throw new Fail(409, 'not_draft');

        const open = await c.query(
          `SELECT id, effective_from FROM region_boundaries
            WHERE region_id = $1 AND status = 'ACTIVE' AND effective_to IS NULL FOR UPDATE`,
          [regionId],
        );
        for (const o of open.rows) {
          if ((o.effective_from as Date).getTime() >= start.getTime()) throw new Fail(409, 'boundary_conflict');
          await c.query('UPDATE region_boundaries SET effective_to = $2 WHERE id = $1', [o.id, start]);
        }
        await c.query(
          `UPDATE region_boundaries SET status = 'ACTIVE', effective_from = $2 WHERE id = $1`,
          [p.data.bid, start],
        );
        const out = await c.query(`SELECT ${boundaryCols} FROM region_boundaries b WHERE b.id = $1`, [p.data.bid]);
        return out.rows[0] as BoundaryRow;
      });
      await audit(pool, {
        userId: req.auth!.user.id,
        action: 'boundary.publish',
        module: 'regions',
        recordId: p.data.bid,
        metadata: { effectiveFrom: start.toISOString() },
      });
      return boundaryOut(row);
    } catch (err) {
      return sendError(reply, err);
    }
  });

  app.post('/boundaries/:bid/archive', { preHandler: app.authenticate }, async (req, reply) => {
    const p = boundaryParam.safeParse(req.params);
    const body = archiveSchema.safeParse(req.body ?? {});
    if (!p.success || !body.success) return sendError(reply, new Fail(400, 'invalid_input'));
    try {
      const regionId = await boundaryRegionId(p.data.bid);
      if (!regionCan(req, 'boundaries.publish', regionId)) throw new Fail(403, 'forbidden');

      const row = await withTx(pool, async (c) => {
        await c.query('SELECT id FROM regions WHERE id = $1 FOR UPDATE', [regionId]);
        const b = await c.query(
          'SELECT status, effective_from FROM region_boundaries WHERE id = $1 FOR UPDATE',
          [p.data.bid],
        );
        const cur = b.rows[0];
        if (cur.status === 'ARCHIVED') throw new Fail(409, 'already_archived');
        // An ACTIVE boundary that is already in force stops covering from now on.
        await c.query(
          `UPDATE region_boundaries
              SET status = 'ARCHIVED',
                  effective_to = CASE WHEN effective_from IS NOT NULL AND effective_from < now()
                                      THEN LEAST(COALESCE(effective_to, now()), now())
                                      ELSE effective_to END
            WHERE id = $1`,
          [p.data.bid],
        );
        const out = await c.query(`SELECT ${boundaryCols} FROM region_boundaries b WHERE b.id = $1`, [p.data.bid]);
        return out.rows[0] as BoundaryRow;
      });
      await audit(pool, {
        userId: req.auth!.user.id,
        action: 'boundary.archive',
        module: 'regions',
        recordId: p.data.bid,
        metadata: { reason: body.data.reason ?? null },
      });
      return boundaryOut(row);
    } catch (err) {
      return sendError(reply, err);
    }
  });
};
