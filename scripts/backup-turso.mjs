import { mkdirSync, readFileSync, writeFileSync } from 'node:fs';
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
if (!env.TURSO_DATABASE_URL || !env.TURSO_AUTH_TOKEN) {
  console.error('TURSO_DATABASE_URL/TURSO_AUTH_TOKEN belum ada di .env');
  process.exit(1);
}
const db = createClient({ url: env.TURSO_DATABASE_URL, authToken: env.TURSO_AUTH_TOKEN });
const tables = ['users','sessions','admin_sessions','posts','display_sessions','feedback','point_ledger','reports','settings','notifications','admin_audit_logs','password_reset_requests'];
const backup = { created_at: new Date().toISOString(), tables: {} };
for (const table of tables) {
  const result = await db.execute(`SELECT * FROM ${table}`);
  backup.tables[table] = result.rows;
}
mkdirSync('backups', { recursive: true });
const file = `backups/temanklip-${new Date().toISOString().replace(/[:.]/g, '-')}.json`;
writeFileSync(file, JSON.stringify(backup, null, 2));
console.log(`BACKUP_OK ${file}`);
db.close();
