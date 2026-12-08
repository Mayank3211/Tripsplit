#!/usr/bin/env node
/**
 * Minimal SQL runner for verifying migrations against Postgres.
 * Usage:
 *   node scripts/db-run.mjs --file supabase/tests/local/00_auth_stub.sql
 *   node scripts/db-run.mjs --sql "select 1"
 *
 * Connection (first match wins):
 *   DATABASE_URL=postgresql://user:password@host:5432/postgres
 *   PGHOST / PGPORT / PGUSER / PGPASSWORD / PGDATABASE
 *
 * Passwords may contain "@" or ":"; the URL is split on the LAST "@" before
 * the host, and sslmode in the query string (or a supabase.com host) enables
 * TLS. The password is never printed.
 */
import { readFileSync } from 'node:fs';
import { Client } from 'pg';

const args = process.argv.slice(2);
const getArg = (name) => {
  const i = args.indexOf(name);
  return i >= 0 ? args[i + 1] : undefined;
};

const sql = getArg('--file') ? readFileSync(getArg('--file'), 'utf8') : getArg('--sql');

if (!sql) {
  console.error('usage: --file <path> | --sql "<query>"');
  process.exit(2);
}

function parseDatabaseUrl(url) {
  const match = /^postgres(?:ql)?:\/\/([^:/]+):(.*)@([^@/]+):(\d+)\/([^?]+)(?:\?(.*))?$/.exec(url);
  if (!match) throw new Error('DATABASE_URL is not a valid postgres URL');
  const [, user, password, host, port, database, query = ''] = match;
  const sslmode = new URLSearchParams(query).get('sslmode');
  return {
    user,
    password,
    host,
    port: Number(port),
    database,
    ssl: sslmode && sslmode !== 'disable' ? { rejectUnauthorized: false } : undefined,
  };
}

const fromUrl = process.env.DATABASE_URL ? parseDatabaseUrl(process.env.DATABASE_URL) : null;

const config = fromUrl ?? {
  host: process.env.PGHOST ?? '127.0.0.1',
  port: Number(process.env.PGPORT ?? 55432),
  user: process.env.PGUSER ?? 'postgres',
  password: process.env.PGPASSWORD ?? 'postgres',
  database: process.env.PGDATABASE ?? 'tripsplit',
};

if (!fromUrl && process.env.PGSSL === 'require') {
  config.ssl = { rejectUnauthorized: false };
}
if (config.host?.endsWith('supabase.com') && !config.ssl) {
  config.ssl = { rejectUnauthorized: false };
}

const client = new Client(config);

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
