import { pool } from '../db.js';
import { upsertAdmin } from '../modules/core/auth.js';
import { normalizeMobile } from '../modules/core/mobile.js';

const mobile = normalizeMobile(process.env.ADMIN_MOBILE ?? '');
const password = process.env.ADMIN_PASSWORD ?? '';
const fullName = (process.env.ADMIN_NAME ?? '').trim() || 'مدیر کل';

if (!mobile || password.length < 10) {
  console.error('ADMIN_MOBILE must be a valid mobile and ADMIN_PASSWORD at least 10 characters.');
  process.exit(1);
}

try {
  const user = await upsertAdmin(pool, { fullName, mobile, password });
  console.log(`SUPER_ADMIN ready: ${user.mobile} (${user.id})`);
} finally {
  await pool.end();
}
