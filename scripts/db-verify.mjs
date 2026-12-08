/**
 * Applies every migration to a scratch database and runs the integrity/RLS
 * probes. Requires PostgreSQL 15+ (the bundled embedded build is fine).
 *
 *   node scripts/db-verify.mjs
 *
 * Environment: PGHOST / PGPORT / PGUSER / PGPASSWORD, PGDATABASE (scratch DB).
 * This never touches Supabase. It is how migrations were verified before
 * being committed.
 */
import { readFileSync, readdirSync } from 'node:fs';
import { join } from 'node:path';
import { Client } from 'pg';

const cwd = process.cwd();
const config = {
  host: process.env.PGHOST ?? '127.0.0.1',
  port: Number(process.env.PGPORT ?? 55432),
  user: process.env.PGUSER ?? 'postgres',
  password: process.env.PGPASSWORD ?? 'postgres',
};
const dbName = process.env.PGDATABASE ?? 'tripsplit_verify';

async function runFile(client, file, label) {
  const sql = readFileSync(file, 'utf8');
  try {
    await client.query(sql);
    console.log(`  ok  ${label}`);
  } catch (error) {
    console.error(`  FAIL ${label}`);
    console.error(`       ${error.message}`);
    if (error.detail) console.error(`       ${error.detail}`);
    throw error;
  }
}

let client;

try {
  const bootstrap = new Client({ ...config, database: 'postgres' });
  await bootstrap.connect();
  await bootstrap.query(`drop database if exists ${dbName} with (force)`);
  await bootstrap.query(`create database ${dbName}`);
  await bootstrap.end();
  console.log(`fresh database ${dbName}`);

  client = new Client({ ...config, database: dbName });
  await client.connect();
  client.on('notice', (msg) => {
    if (msg.message) console.log(`      ${msg.message}`);
  });

  console.log('applying migrations');
  await runFile(client, join(cwd, 'supabase/tests/local/00_auth_stub.sql'), 'auth stub');

  const migrations = readdirSync(join(cwd, 'supabase/migrations'))
    .filter((file) => file.endsWith('.sql'))
    .sort();

  for (const file of migrations) {
    await runFile(client, join(cwd, 'supabase/migrations', file), file);
  }

  console.log('running probes');
  await runFile(client, join(cwd, 'supabase/tests/local/10_probes.sql'), 'integrity + RLS probes');
  await runFile(client, join(cwd, 'supabase/tests/local/20_cascade_probe.sql'), 'cascade probe');
  await runFile(client, join(cwd, 'supabase/tests/local/30_edge_cases.sql'), 'edge-case probes');
  await runFile(client, join(cwd, 'supabase/tests/local/40_journey.sql'), 'full journey');
  await runFile(client, join(cwd, 'supabase/tests/local/70_map.sql'), 'map coordinates');
  await runFile(client, join(cwd, 'supabase/tests/local/50_packing.sql'), 'packing checklist');
  await runFile(client, join(cwd, 'supabase/tests/local/60_polls.sql'), 'polls');

  console.log('\nAll database checks passed.');
} catch (error) {
  console.error('\nVerification failed:', error.message);
  process.exitCode = 1;
} finally {
  await client?.end().catch(() => {});
}
