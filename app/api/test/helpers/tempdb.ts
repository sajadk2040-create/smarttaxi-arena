import pg from 'pg';
import { runMigrations } from '../../src/migrate.js';

/** Creates a throwaway database from DATABASE_URL, migrates it, and returns a pool plus a drop() cleanup. */
export async function createTempDb() {
  process.env.ROUTER_URL = ''; // tests price trips from the distance they send, whatever router this machine has switched on (s033)
  const url = process.env.DATABASE_URL!;
  const admin = new pg.Client({ connectionString: url });
  await admin.connect();
  const name = `smarttaxi_test_${Date.now()}_${Math.floor(Math.random() * 1e6)}`;
  await admin.query(`CREATE DATABASE ${name}`);

  const u = new URL(url);
  u.pathname = `/${name}`;
  const pool = new pg.Pool({ connectionString: u.toString() });
  pool.on('error', () => undefined); // DROP ... WITH (FORCE) may kill idle clients
  await runMigrations(pool);

  return {
    pool,
    async drop() {
      await pool.end();
      await admin.query(`DROP DATABASE ${name} WITH (FORCE)`);
      await admin.end();
    },
  };
}
