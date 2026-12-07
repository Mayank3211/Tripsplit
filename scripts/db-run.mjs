#!/usr/bin/env node
/**
 * Minimal SQL runner for the local embedded Postgres used to verify migrations.
 * Usage:
 *   node scripts/db-run.mjs --file supabase/tests/local/00_auth_stub.sql
 *   node scripts/db-run.mjs --sql "select 1"
 * Env: PGHOST (127.0.0.1), PGPORT (55432), PGUSER (postgres), PGDATABASE (tripsplit)
 */
import { readFileSync } from 'node:fs';
import { Client } from 'pg';

const args = process.argv.slice(2);
const getArg = (name) => {
  const i = args.indexOf(name);
  return i >= 0 ? args[i + 1] : undefined;
};

const sql = getArg('--file')
  ? readFileSync(getArg('--file'), 'utf8')
  : getArg('--sql');

if (!sql) {
  console.error('usage: --file <path> | --sql "<query>"');
  process.exit(2);
}

const client = new Client({
  host: process.env.PGHOST ?? '127.0.0.1',
  port: Number(process.env.PGPORT ?? 55432),
  user: process.env.PGUSER ?? 'postgres',
  password: process.env.PGPASSWORD ?? 'postgres',
  database: process.env.PGDATABASE ?? 'tripsplit',
});

try {
  await client.connect();
  client.on('notice', (msg) => {
    if (msg.message) console.log('NOTICE:', msg.message);
  });
  const res = await client.query(sql);
  const results = Array.isArray(res) ? res : [res];
  const withRows = results.filter((r) => (r.rows?.length ?? 0) > 0);
  if (withRows.length > 0) {
    for (const r of withRows) console.table(r.rows);
  } else {
    console.log('OK');
  }
} catch (err) {
  console.error('SQL ERROR:', err.message);
  if (err.detail) console.error('DETAIL:', err.detail);
  if (err.hint) console.error('HINT:', err.hint);
  if (err.position) console.error('POSITION:', err.position);
  process.exit(1);
} finally {
  await client.end().catch(() => {});
}
