/**
 * One-time platform bootstrap: creates the SaaS admin employee under the
 * seeded platform company. Usage (after migrations + seed):
 *   BOOTSTRAP_ADMIN_EMAIL=... BOOTSTRAP_ADMIN_PASSWORD=... npm run bootstrap-admin
 * Idempotent: exits quietly if the admin already exists.
 */
import { Pool } from 'pg';
import * as bcrypt from 'bcryptjs';

async function main() {
  const email = (process.env.BOOTSTRAP_ADMIN_EMAIL ?? '').toLowerCase();
  const password = process.env.BOOTSTRAP_ADMIN_PASSWORD ?? '';
  const name = process.env.BOOTSTRAP_ADMIN_NAME ?? 'SaaS Admin';
  if (!email || password.length < 10) {
    throw new Error('Set BOOTSTRAP_ADMIN_EMAIL and BOOTSTRAP_ADMIN_PASSWORD (>= 10 chars)');
  }
  const pool = new Pool({ connectionString: process.env.DATABASE_URL });
  const client = await pool.connect();
  try {
    await client.query('BEGIN');
    const platform = await client.query(`SELECT id FROM companies WHERE is_platform AND deleted_at IS NULL ORDER BY created_at LIMIT 1`);
    if (!platform.rows[0]) throw new Error('Platform company missing — run db/seeds/0001_platform_seed.sql first');
    const companyId = platform.rows[0].id;
    const existing = await client.query('SELECT id FROM employees WHERE login_email = $1', [email]);
    if (existing.rows[0]) {
      console.log('Bootstrap admin already exists:', email);
      await client.query('ROLLBACK');
      return;
    }
    const hash = await bcrypt.hash(password, 12);
    const emp = await client.query(
      'INSERT INTO employees (company_id, full_name, login_email, password_hash) VALUES ($1,$2,$3,$4) RETURNING id',
      [companyId, name, email, hash],
    );
    const role = await client.query(`SELECT id FROM roles WHERE company_id IS NULL AND name = 'SaaS Admin'`);
    if (!role.rows[0]) throw new Error('SaaS Admin role missing — run the platform seed first');
    await client.query('INSERT INTO employee_roles (employee_id, role_id) VALUES ($1,$2)', [emp.rows[0].id, role.rows[0].id]);
    await client.query('COMMIT');
    console.log('Bootstrap SaaS admin created:', email, '(TOTP enrollment is required at first login)');
  } catch (err) {
    await client.query('ROLLBACK');
    throw err;
  } finally {
    client.release();
    await pool.end();
  }
}
main().catch((err) => {
  console.error(err);
  process.exit(1);
});
