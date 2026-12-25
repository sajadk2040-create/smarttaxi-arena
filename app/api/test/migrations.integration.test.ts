import { describe, it, expect } from 'vitest';
import pg from 'pg';
import { runMigrations } from '../src/migrate.js';

const url = process.env.DATABASE_URL;

// Runs only where a real Postgres is reachable (inside the api container).
describe.skipIf(!url)('migrations (integration)', () => {
  it('build the core schema and seed the catalog in a throwaway database', async () => {
    const admin = new pg.Client({ connectionString: url });
    await admin.connect();
    const name = `smarttaxi_test_${Date.now()}`;
    await admin.query(`CREATE DATABASE ${name}`);

    const testUrl = new URL(url!);
    testUrl.pathname = `/${name}`;
    const pool = new pg.Pool({ connectionString: testUrl.toString() });
    pool.on('error', () => undefined); // DROP ... WITH (FORCE) may kill idle clients

    try {
      const applied = await runMigrations(pool);
      expect(applied.length).toBeGreaterThanOrEqual(2);
      expect(await runMigrations(pool)).toEqual([]); // idempotent

      const count = async (sql: string) => Number((await pool.query(sql)).rows[0].n);
      expect(await count('SELECT count(*) AS n FROM roles')).toBe(6);
      expect(await count('SELECT count(*) AS n FROM permissions')).toBe(27);

      const perRole = async (code: string) =>
        count(
          `SELECT count(*) AS n FROM role_permissions rp JOIN roles r ON r.id = rp.role_id WHERE r.code = '${code}'`,
        );
      expect(await perRole('SUPER_ADMIN')).toBe(27);
      expect(await perRole('REGION_MANAGER')).toBe(13);
      expect(await perRole('FINANCE_MANAGER')).toBe(5);
      expect(await perRole('DRIVER')).toBe(2);

      // constraints
      await pool.query(`INSERT INTO users (full_name, mobile) VALUES ('الف', '09120000001')`);
      await expect(
        pool.query(`INSERT INTO users (full_name, mobile) VALUES ('ب', '09120000001')`),
      ).rejects.toThrow();

      const uid = (await pool.query(`SELECT id FROM users LIMIT 1`)).rows[0].id;
      const rid = (await pool.query(`SELECT id FROM roles WHERE code = 'DRIVER'`)).rows[0].id;
      await pool.query(`INSERT INTO user_roles (user_id, role_id) VALUES ($1, $2)`, [uid, rid]);
      await expect(
        pool.query(`INSERT INTO user_roles (user_id, role_id) VALUES ($1, $2)`, [uid, rid]),
      ).rejects.toThrow(); // same active grant twice
      await expect(
        pool.query(
          `INSERT INTO user_roles (user_id, role_id, scope_type) VALUES ($1, $2, 'REGION')`,
          [uid, rid],
        ),
      ).rejects.toThrow(); // scoped role needs a scope_id
    } finally {
      await pool.end();
      await admin.query(`DROP DATABASE ${name} WITH (FORCE)`);
      await admin.end();
    }
  }, 30000);
});
