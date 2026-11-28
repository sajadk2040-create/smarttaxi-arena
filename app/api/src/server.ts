import { buildApp } from './app.js';
import { checkDb } from './db.js';

const app = buildApp({ checkDb }, true);
const port = Number(process.env.PORT ?? 3000);

app.listen({ port, host: '0.0.0.0' }).catch((err) => {
  app.log.error(err);
  process.exit(1);
});
