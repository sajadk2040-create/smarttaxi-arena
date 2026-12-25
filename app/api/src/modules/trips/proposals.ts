import type { FastifyPluginAsync } from 'fastify';
import type { Pool } from 'pg';
import { z } from 'zod';
import { audit } from '../core/auth.js';
import { allowedScopeIds, can } from '../core/authz.js';
import { assignIssue } from './dispatchRules.js';
import { addEvent, debtIssue, Fail, factsOf, loadStates, maxBatchOf, sendError, tcols, withTx, type TripRow } from './dispatch.js';

const idParam = z.object({ id: z.string().uuid() });
const toman = (rial: number) => Math.round(rial / 10).toLocaleString('en-US');

type ProposalRow = {
  id: string;
  trip_id: string;
  driver_id: string;
  region_id: string;
  wave: number;
  distance_to_anchor_m: number | null;
  expires_at: Date;
  trip_code: string;
  origin_title: string;
  destination_title: string;
  estimated_fare: number;
  recipient_name: string | null;
  driver_name: string;
  active_trips: number;
};

export const proposalRoutes: FastifyPluginAsync<{ pool: Pool }> = async (app, { pool }) => {
  // ---------- manager: the automatic offers on top of a driver's batch that wait for a yes ----------
  app.get('/dispatch/proposals', { preHandler: app.authenticate }, async (req, reply) => {
    const allowed = allowedScopeIds(req.auth!.grants, 'trips.manage', 'REGION');
    if (allowed !== 'ALL' && allowed.length === 0) return sendError(reply, new Fail(403, 'forbidden'));
    const r = await pool.query(
      `SELECT bp.id, bp.trip_id, bp.driver_id, bp.region_id, bp.wave, bp.distance_to_anchor_m, bp.expires_at,
              t.code AS trip_code, t.origin_title, t.destination_title, t.estimated_fare, t.recipient_name,
              u.full_name AS driver_name,
              (SELECT count(*)::int FROM trips x WHERE x.driver_id = bp.driver_id AND x.status IN ('ASSIGNED', 'ACCEPTED', 'ARRIVED', 'ON_TRIP')) AS active_trips
         FROM batch_proposals bp
         JOIN trips t ON t.id = bp.trip_id
         JOIN drivers d ON d.id = bp.driver_id
         JOIN users u ON u.id = d.user_id
        WHERE bp.status = 'PENDING' AND bp.expires_at > now() AND t.status = 'REQUESTED'
          AND ($1::boolean OR bp.region_id = ANY($2::uuid[]))
        ORDER BY bp.created_at`,
      [allowed === 'ALL', allowed === 'ALL' ? [] : allowed],
    );
    return {
      items: (r.rows as ProposalRow[]).map((x) => ({
        id: x.id,
        tripId: x.trip_id,
        tripCode: x.trip_code,
        origin: x.origin_title,
        destination: x.destination_title,
        fare: x.estimated_fare,
        recipientName: x.recipient_name,
        driver: { id: x.driver_id, fullName: x.driver_name, activeTrips: x.active_trips },
        distanceMeters: x.distance_to_anchor_m,
        wave: x.wave,
        expiresAt: x.expires_at,
      })),
    };
  });

  // ---------- manager: yes — the driver is offered the delivery (and may take it); the other offers stay ----------
  app.post('/dispatch/proposals/:id/approve', { preHandler: app.authenticate }, async (req, reply) => {
    const p = idParam.safeParse(req.params);
    if (!p.success) return sendError(reply, new Fail(400, 'invalid_input'));
    const userId = req.auth!.user.id;
    try {
      await withTx(pool, async (c) => {
        const pr = await c.query(`SELECT id, trip_id, driver_id, region_id, wave, distance_to_anchor_m, status, (expires_at <= now()) AS over FROM batch_proposals WHERE id = $1 FOR UPDATE`, [p.data.id]);
        if (pr.rowCount === 0) throw new Fail(404, 'not_found');
        const x = pr.rows[0] as { id: string; trip_id: string; driver_id: string; region_id: string; wave: number; distance_to_anchor_m: number | null; status: string; over: boolean };
        if (!can(req.auth!.grants, 'trips.manage', { type: 'REGION', id: x.region_id })) throw new Fail(404, 'not_found');
        if (x.status !== 'PENDING') throw new Fail(409, 'already_decided');

        const tr = await c.query(`SELECT ${tcols}, (t.offers_closed_at IS NOT NULL) AS closed FROM trips t WHERE t.id = $1 FOR UPDATE`, [x.trip_id]);
        const t = tr.rows[0] as TripRow & { closed: boolean };
        // the trip was taken, cancelled or its window ran out while the proposal waited: it is no longer an offer to make
        if (t.status !== 'REQUESTED' || t.closed || x.over) {
          await c.query(`UPDATE batch_proposals SET status = 'EXPIRED', decided_at = now() WHERE id = $1`, [x.id]);
          throw new Fail(409, t.status === 'REQUESTED' ? 'offer_expired' : 'trip_taken');
        }
        const [s] = await loadStates(c, 'd.id = $2', [x.driver_id], t.id, false);
        const issue = s ? (assignIssue(factsOf(s), t.region_id, { tripType: t.trip_type, maxBatch: await maxBatchOf(c, t.region_id) }) ?? debtIssue(s)) : 'driver_not_approved';
        if (issue) {
          await c.query(`UPDATE batch_proposals SET status = 'EXPIRED', decided_at = now() WHERE id = $1`, [x.id]);
          throw new Fail(409, issue); // the driver's situation changed (full, closed, offline, ...)
        }
        await c.query(
          `INSERT INTO trip_offers (trip_id, driver_id, wave, distance_to_origin_m, expires_at)
           SELECT $1::uuid, $2::uuid, $3::smallint, $4::int, offers_ends_at FROM trips WHERE id = $1::uuid
           ON CONFLICT DO NOTHING`,
          [t.id, x.driver_id, x.wave, x.distance_to_anchor_m],
        );
        await c.query(
          `INSERT INTO notifications (user_id, kind, title, body, trip_id, dedupe_key) VALUES ($1, 'OFFER', 'بستهٔ تازه برای دور شما', $2, $3, $4) ON CONFLICT DO NOTHING`,
          [s.user_id, `از ${t.origin_title} به ${t.destination_title}، ${toman(t.estimated_fare)} تومان`, t.id, `offer:${t.id}:${x.driver_id}`],
        );
        await c.query(`UPDATE batch_proposals SET status = 'APPROVED', decided_by = $2, decided_at = now() WHERE id = $1`, [x.id, userId]);
        await addEvent(c, t.id, 'TRIP_OFFERED', 'REQUESTED', 'REQUESTED', userId, 'MANAGER', null, { wave: x.wave, driverIds: [x.driver_id], via: 'APPROVAL' });
      });
      await audit(pool, { userId, action: 'dispatch.proposal_approve', module: 'trips', recordId: p.data.id });
      return { approved: true };
    } catch (err) {
      return sendError(reply, err);
    }
  });

  // ---------- manager: no — this driver is not offered this delivery (the others still are) ----------
  app.post('/dispatch/proposals/:id/reject', { preHandler: app.authenticate }, async (req, reply) => {
    const p = idParam.safeParse(req.params);
    if (!p.success) return sendError(reply, new Fail(400, 'invalid_input'));
    const userId = req.auth!.user.id;
    const r = await pool.query(`SELECT region_id, status FROM batch_proposals WHERE id = $1`, [p.data.id]);
    if (r.rowCount === 0 || !can(req.auth!.grants, 'trips.manage', { type: 'REGION', id: r.rows[0].region_id as string })) return sendError(reply, new Fail(404, 'not_found'));
    if (r.rows[0].status !== 'PENDING') return sendError(reply, new Fail(409, 'already_decided'));
    await pool.query(`UPDATE batch_proposals SET status = 'REJECTED', decided_by = $2, decided_at = now() WHERE id = $1 AND status = 'PENDING'`, [p.data.id, userId]);
    await audit(pool, { userId, action: 'dispatch.proposal_reject', module: 'trips', recordId: p.data.id });
    return { rejected: true };
  });
};
