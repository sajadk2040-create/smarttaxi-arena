import { buildApp } from './app.js';
import { checkDb, pool } from './db.js';
import { runMigrations } from './migrate.js';

const app = buildApp({ checkDb, pool }, true);
const port = Number(process.env.PORT ?? 3000);

try {
  const applied = await runMigrations(pool);
  app.log.info({ applied }, 'migrations finished');
  await app.listen({ port, host: '0.0.0.0' });
} catch (err) {
  app.log.error(err);
  process.exit(1);
}
