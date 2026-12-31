import { readFileSync, writeFileSync } from 'node:fs';
import { createClient } from '@libsql/client/web';

function loadEnv() {
  const values = {};
  try {
    for (const line of readFileSync('.env', 'utf8').replace(/^\uFEFF/, '').split(/\r?\n/)) {
      const match = line.match(/^\s*([A-Z0-9_]+)\s*=\s*(.*)\s*$/);
      if (match) values[match[1]] = match[2].replace(/^['"]|['"]$/g, '');
    }
  } catch {}
  return { ...values, ...process.env };
}

const env = loadEnv();
const result = {
  ok: false,
  checked_at: new Date().toISOString(),
  database_host: null,
  tables: [],
  counts: {},
  error: null,
};

let db;
try {
  if (!env.TURSO_DATABASE_URL || !env.TURSO_AUTH_TOKEN) {
    throw new Error('TURSO_DATABASE_URL atau TURSO_AUTH_TOKEN belum ada di .env');
  }
  result.database_host = new URL(env.TURSO_DATABASE_URL.replace(/^libsql:/, 'https:')).host;
  db = createClient({ url: env.TURSO_DATABASE_URL, authToken: env.TURSO_AUTH_TOKEN });
  await db.execute('SELECT 1 AS ok');
  const tables = await db.execute(
    "SELECT name FROM sqlite_master WHERE type = 'table' AND name NOT LIKE 'sqlite_%' ORDER BY name",
  );
  result.tables = tables.rows.map((row) => String(row.name));
  for (const table of ['users', 'posts', 'feedback', 'point_ledger', 'reports', 'settings']) {
    if (!result.tables.includes(table)) continue;
    const count = await db.execute(`SELECT COUNT(*) AS total FROM ${table}`);
    result.counts[table] = Number(count.rows[0]?.total ?? 0);
  }
  result.ok = true;
} catch (error) {
  result.error = error instanceof Error ? error.message : String(error);
} finally {
  db?.close();
}

writeFileSync('turso-status.json', `${JSON.stringify(result, null, 2)}\n`);
console.log(result.ok ? 'TURSO_OK' : 'TURSO_ERROR');
console.log(JSON.stringify(result, null, 2));
process.exitCode = result.ok ? 0 : 1;
