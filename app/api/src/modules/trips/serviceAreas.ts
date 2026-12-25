import type { FastifyPluginAsync } from 'fastify';
import type { Pool } from 'pg';

/** What a passenger needs to see where a trip can start: the active boundary of every active region. */
export const serviceAreaRoutes: FastifyPluginAsync<{ pool: Pool }> = async (app, { pool }) => {
  app.get('/service-areas', { preHandler: app.authenticate }, async () => {
    const r = await pool.query(
      `SELECT bd.id, r.id AS region_id, r.name AS region_name, r.display_color AS color, ST_AsGeoJSON(bd.geom)::json AS geometry
         FROM region_boundaries bd JOIN regions r ON r.id = bd.region_id
        WHERE bd.status = 'ACTIVE' AND r.status = 'ACTIVE'
          AND tstzrange(bd.effective_from, bd.effective_to) @> now()
        ORDER BY r.name`,
    );
    return {
      items: (r.rows as { id: string; region_id: string; region_name: string; color: string; geometry: unknown }[]).map((x) => ({
        id: x.id,
        regionId: x.region_id,
        regionName: x.region_name,
        color: x.color,
        geometry: x.geometry,
      })),
    };
  });
};
