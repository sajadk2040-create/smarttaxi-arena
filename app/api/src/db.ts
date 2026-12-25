import pg from 'pg';

const { Pool } = pg;

export const pool = new Pool({ connectionString: process.env.DATABASE_URL });

// An idle client can be dropped by the server (restart, admin kill). Without a listener Node treats it as fatal.
pool.on('error', (err) => {
  console.error('pg pool idle client error:', err.message);
});

export async function checkDb(): Promise<boolean> {
  const r = await pool.query('SELECT 1 AS ok');
  return r.rows[0]?.ok === 1;
}
