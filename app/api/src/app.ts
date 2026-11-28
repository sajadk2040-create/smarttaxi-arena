import Fastify from 'fastify';

export type Deps = {
  checkDb: () => Promise<boolean>;
};

export function buildApp(deps: Deps, logger = false) {
  const app = Fastify({ logger });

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

  return app;
}
