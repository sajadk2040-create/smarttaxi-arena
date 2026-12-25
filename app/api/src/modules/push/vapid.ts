import type { Pool } from 'pg';
import { generateVapid, type VapidKeys } from './webpush.js';

export const pushSubject = (env: Record<string, string | undefined> = process.env): string => (env.PUSH_SUBJECT ?? '').trim() || 'mailto:admin@smarttaxi.local';

/** The server's key pair: made on first use, then kept in the database so subscriptions stay valid across restarts. */
export async function ensureVapid(pool: Pool): Promise<VapidKeys> {
  const read = async () => {
    const r = await pool.query('SELECT public_key, private_jwk FROM push_config WHERE id');
    return r.rows[0] ? ({ publicKey: r.rows[0].public_key as string, privateJwk: r.rows[0].private_jwk as JsonWebKey } satisfies VapidKeys) : null;
  };
  const have = await read();
  if (have) return have;
  const made = generateVapid();
  await pool.query('INSERT INTO push_config (id, public_key, private_jwk) VALUES (true, $1, $2) ON CONFLICT DO NOTHING', [made.publicKey, JSON.stringify(made.privateJwk)]);
  return (await read()) as VapidKeys; // if two requests raced, both read the winner's keys
}
