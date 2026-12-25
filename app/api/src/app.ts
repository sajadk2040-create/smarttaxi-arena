import Fastify from 'fastify';
import type { Pool } from 'pg';
import { authPlugin } from './modules/core/authPlugin.js';
import { coreRoutes } from './modules/core/routes.js';
import { driverRoutes } from './modules/drivers/routes.js';
import { pricingRoutes } from './modules/pricing/routes.js';
import { tripRoutes } from './modules/trips/routes.js';
import { dispatchRoutes } from './modules/trips/dispatch.js';
import { documentRoutes } from './modules/drivers/documents.js';
import { reportRoutes } from './modules/trips/reports.js';
import { financeRoutes } from './modules/trips/finance.js';
import { ratingRoutes } from './modules/trips/ratings.js';
import { autoDispatchRoutes } from './modules/trips/autoDispatch.js';
import { progressRoutes } from './modules/trips/progress.js';
import { scheduleRoutes } from './modules/trips/schedule.js';
import { serviceAreaRoutes } from './modules/trips/serviceAreas.js';
import { trackingRoutes } from './modules/trips/tracking.js';
import { etaRoutes } from './modules/trips/eta.js';
import { offerRoutes } from './modules/trips/offers.js';
import { planRoutes } from './modules/trips/plan.js';
import { proposalRoutes } from './modules/trips/proposals.js';
import { tripMapRoutes } from './modules/trips/tripMap.js';
import { trackPublicRoutes } from './modules/trips/trackPublic.js';
import { notificationRoutes } from './modules/notifications/routes.js';
import { pushRoutes } from './modules/push/routes.js';
import { regionRoutes } from './modules/regions/routes.js';
import type { SmsSender } from './modules/core/sms.js';

export type Deps = {
  checkDb: () => Promise<boolean>;
  /** When provided, the auth/users and region routes are registered. */
  pool?: Pool;
  /** Sends text messages (the delivery code to a recipient); nothing is sent when it is not given and not configured in the environment. */
  sms?: SmsSender;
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
    app.register(authPlugin, { pool: deps.pool });
    app.register(coreRoutes, { pool: deps.pool });
    app.register(regionRoutes, { pool: deps.pool });
    app.register(driverRoutes, { pool: deps.pool });
    app.register(pricingRoutes, { pool: deps.pool });
    app.register(tripRoutes, { pool: deps.pool });
    app.register(dispatchRoutes, { pool: deps.pool });
    app.register(progressRoutes, { pool: deps.pool, sms: deps.sms });
    app.register(serviceAreaRoutes, { pool: deps.pool });
    app.register(trackingRoutes, { pool: deps.pool });
    app.register(tripMapRoutes, { pool: deps.pool });
    app.register(trackPublicRoutes, { pool: deps.pool });
    app.register(offerRoutes, { pool: deps.pool });
    app.register(etaRoutes, { pool: deps.pool });
    app.register(planRoutes, { pool: deps.pool });
    app.register(proposalRoutes, { pool: deps.pool });
    app.register(scheduleRoutes, { pool: deps.pool });
    app.register(autoDispatchRoutes, { pool: deps.pool });
    app.register(documentRoutes, { pool: deps.pool });
    app.register(ratingRoutes, { pool: deps.pool });
    app.register(financeRoutes, { pool: deps.pool });
    app.register(reportRoutes, { pool: deps.pool });
    app.register(notificationRoutes, { pool: deps.pool });
    app.register(pushRoutes, { pool: deps.pool });
  }

  return app;
}
