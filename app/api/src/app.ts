import Fastify from 'fastify';
import type { Pool } from 'pg';
import { coreRoutes } from './modules/core/routes.js';

export type Deps = {
  checkDb: () => Promise<boolean>;
  /** When provided, the core (auth/users) routes are registered. */
  pool?: Pool;
};

export function buildApp(deps: Deps, logger = false) {
  // The API is only reachable through the web container's nginx, so proxy headers are trusted.
  const app = Fastify({ logger, trustProxy: true });

  app.get('/health', async (_req, reply) => {
    let db = false;
    try {
      db = await deps.checkDb();
    } catch {
      db = false;
    }
    const body = {
      status: db ? 'ok' : 'degraded',
      db,
      time: new Date().toISOString(),
    };
    return reply.code(db ? 200 : 503).send(body);
  });

  if (deps.pool) {
    app.register(coreRoutes, { pool: deps.pool });
  }

  return app;
}
