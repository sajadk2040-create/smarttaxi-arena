import type { FastifyPluginAsync } from 'fastify';
import type { Pool } from 'pg';
import { z } from 'zod';
import { audit } from '../core/auth.js';
import { Fail, sendError, withTx } from './dispatch.js';
import { loadSlots } from './scheduleDb.js';
import { isWithinSchedule, MAX_ONLINE_HOURS, MAX_SLOTS, validateSlots } from './scheduleRules.js';

const slotSchema = z
  .object({
    weekday: z.number().int().min(0).max(6),
    startMinute: z.number().int().min(0).max(1439),
    endMinute: z.number().int().min(1).max(1440),
  })
  .refine((s) => s.endMinute > s.startMinute);
const bodySchema = z.object({ slots: z.array(slotSchema).max(MAX_SLOTS) });

export const scheduleRoutes: FastifyPluginAsync<{ pool: Pool }> = async (app, { pool }) => {
  const myDriverId = async (userId: string) => {
    const d = await pool.query('SELECT id FROM drivers WHERE user_id = $1', [userId]);
    if (d.rowCount === 0) throw new Fail(404, 'not_found');
    return d.rows[0].id as string;
  };

  app.get('/drivers/me/schedule', { preHandler: app.authenticate }, async (req, reply) => {
    try {
      const slots = await loadSlots(pool, await myDriverId(req.auth!.user.id));
      return { slots, maxOnlineHours: MAX_ONLINE_HOURS, withinNow: isWithinSchedule(slots, new Date()) };
    } catch (err) {
      return sendError(reply, err);
    }
  });

  // replaces the whole weekly schedule; an empty list removes every restriction
  app.put('/drivers/me/schedule', { preHandler: app.authenticate }, async (req, reply) => {
    const b = bodySchema.safeParse(req.body);
    if (!b.success) return sendError(reply, new Fail(400, 'invalid_input'));
    if (validateSlots(b.data.slots)) return sendError(reply, new Fail(400, 'invalid_schedule'));
    const userId = req.auth!.user.id;
    try {
      const driverId = await myDriverId(userId);
      await withTx(pool, async (c) => {
        await c.query('DELETE FROM driver_schedules WHERE driver_id = $1', [driverId]);
        for (const s of b.data.slots) {
          await c.query('INSERT INTO driver_schedules (driver_id, weekday, start_min, end_min) VALUES ($1, $2, $3, $4)', [
            driverId, s.weekday, s.startMinute, s.endMinute,
          ]);
        }
      });
      await audit(pool, { userId, action: 'driver.schedule', module: 'drivers', recordId: driverId });
      const slots = await loadSlots(pool, driverId);
      return { slots, maxOnlineHours: MAX_ONLINE_HOURS, withinNow: isWithinSchedule(slots, new Date()) };
    } catch (err) {
      return sendError(reply, err);
    }
  });
};
