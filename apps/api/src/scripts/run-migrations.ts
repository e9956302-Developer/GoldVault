/**
 * Deployment migration runner: applies db/migrations/*.sql then
 * db/seeds/*.sql, in filename order, each file in its own transaction,
 * tracked in a schema_migrations table so re-runs are no-ops.
 * Usage: DATABASE_URL=... npm run migrate   (after npm run build)
 */
import { Pool } from 'pg';
import { promises as fs } from 'fs';
import * as path from 'path';

async function findDir(candidates: string[]): Promise<string> {
  for (const c of candidates) {
    try {
      const st = await fs.stat(c);
      if (st.isDirectory()) return c;
    } catch { /* keep looking */ }
  }
  throw new Error(`None of these directories exist: ${candidates.join(', ')}`);
}

async function main() {
  const pool = new Pool({ connectionString: process.env.DATABASE_URL });
  const client = await pool.connect();
  try {
    await client.query(`CREATE TABLE IF NOT EXISTS schema_migrations (
      name text PRIMARY KEY, applied_at timestamptz NOT NULL DEFAULT now())`);
    // dist/scripts -> repo root is ../../.. ; also support running from source.
    const migrationsDir = await findDir([
      path.resolve(__dirname, '../../../db/migrations'),
      path.resolve(__dirname, '../../../../db/migrations'),
      path.resolve(process.cwd(), '../../db/migrations'),
      path.resolve(process.cwd(), 'db/migrations'),
    ]);
    const seedsDir = path.join(path.dirname(migrationsDir), 'seeds');
    const applied = new Set(
      (await client.query('SELECT name FROM schema_migrations')).rows.map((r: any) => r.name),
    );
    const run = async (dir: string, prefix: string) => {
      const files = (await fs.readdir(dir)).filter((f) => f.endsWith('.sql')).sort();
      for (const file of files) {
        const key = prefix + file;
        if (applied.has(key)) { console.log('skip', key); continue; }
        const sql = await fs.readFile(path.join(dir, file), 'utf8');
        console.log('apply', key);
        await client.query('BEGIN');
        try {
          await client.query(sql);
          await client.query('INSERT INTO schema_migrations (name) VALUES ($1)', [key]);
          await client.query('COMMIT');
        } catch (err) {
          await client.query('ROLLBACK');
          throw err;
        }
      }
    };
    await run(migrationsDir, '');
    await run(seedsDir, 'seed:');
    console.log('Migrations complete.');
  } finally {
    client.release();
    await pool.end();
  }
}
main().catch((err) => { console.error(err); process.exit(1); });
