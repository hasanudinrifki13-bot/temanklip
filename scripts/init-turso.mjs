import { readFileSync } from 'node:fs';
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
  console.error('TURSO_ERROR: TURSO_DATABASE_URL atau TURSO_AUTH_TOKEN belum ada di .env');
  process.exit(1);
}

const schema = [
  "CREATE TABLE IF NOT EXISTS users (\n      id TEXT PRIMARY KEY,\n      username TEXT NOT NULL UNIQUE COLLATE NOCASE,\n      display_name TEXT NOT NULL,\n      niche TEXT NOT NULL DEFAULT 'Umum',\n      password_hash TEXT NOT NULL,\n      role TEXT NOT NULL DEFAULT 'user',\n      status TEXT NOT NULL DEFAULT 'active',\n      created_at TEXT NOT NULL,\n      last_login_at TEXT\n    )",
  "CREATE TABLE IF NOT EXISTS sessions (\n      token_hash TEXT PRIMARY KEY,\n      user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,\n      expires_at TEXT NOT NULL,\n      created_at TEXT NOT NULL\n    )",
  "CREATE TABLE IF NOT EXISTS posts (\n      id TEXT PRIMARY KEY,\n      user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,\n      platform TEXT NOT NULL,\n      url TEXT NOT NULL,\n      normalized_url TEXT NOT NULL,\n      video_id TEXT NOT NULL,\n      title TEXT NOT NULL,\n      niche TEXT NOT NULL DEFAULT 'Umum',\n      status TEXT NOT NULL DEFAULT 'active',\n      is_demo INTEGER NOT NULL DEFAULT 0,\n      created_at TEXT NOT NULL,\n      expires_at TEXT NOT NULL\n    )",
  "CREATE TABLE IF NOT EXISTS display_sessions (\n      id TEXT PRIMARY KEY,\n      name TEXT NOT NULL,\n      start_time TEXT NOT NULL,\n      end_time TEXT NOT NULL,\n      quota INTEGER NOT NULL DEFAULT 20,\n      is_active INTEGER NOT NULL DEFAULT 1,\n      created_at TEXT NOT NULL,\n      updated_at TEXT NOT NULL\n    )",
  "DROP INDEX IF EXISTS posts_active_video_unique",
  "CREATE INDEX IF NOT EXISTS posts_feed_idx ON posts(status, expires_at, created_at DESC)",
  "CREATE TABLE IF NOT EXISTS feedback (\n      id TEXT PRIMARY KEY,\n      post_id TEXT NOT NULL REFERENCES posts(id) ON DELETE CASCADE,\n      user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,\n      aspect TEXT NOT NULL,\n      body TEXT NOT NULL,\n      normalized_body TEXT NOT NULL,\n      helpful INTEGER NOT NULL DEFAULT 0,\n      points_awarded INTEGER NOT NULL DEFAULT 0,\n      created_at TEXT NOT NULL,\n      UNIQUE(post_id, user_id)\n    )",
  "CREATE TABLE IF NOT EXISTS point_ledger (\n      id TEXT PRIMARY KEY,\n      user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,\n      amount INTEGER NOT NULL,\n      kind TEXT NOT NULL,\n      status TEXT NOT NULL DEFAULT 'available',\n      reference_id TEXT,\n      idempotency_key TEXT NOT NULL UNIQUE,\n      note TEXT NOT NULL DEFAULT '',\n      created_at TEXT NOT NULL\n    )",
  "CREATE INDEX IF NOT EXISTS point_ledger_user_idx ON point_ledger(user_id, created_at DESC)",
  "CREATE TABLE IF NOT EXISTS reports (\n      id TEXT PRIMARY KEY,\n      post_id TEXT NOT NULL REFERENCES posts(id) ON DELETE CASCADE,\n      reporter_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,\n      reason TEXT NOT NULL,\n      status TEXT NOT NULL DEFAULT 'open',\n      created_at TEXT NOT NULL,\n      UNIQUE(post_id, reporter_id)\n    )",
  "CREATE TABLE IF NOT EXISTS settings (\n      key TEXT PRIMARY KEY,\n      value TEXT NOT NULL,\n      updated_at TEXT NOT NULL\n    )",
  "CREATE TABLE IF NOT EXISTS auth_otps (\n      id TEXT PRIMARY KEY,\n      email TEXT NOT NULL COLLATE NOCASE,\n      code_hash TEXT NOT NULL,\n      purpose TEXT NOT NULL,\n      display_name TEXT,\n      username TEXT,\n      niche TEXT,\n      attempts INTEGER NOT NULL DEFAULT 0,\n      request_ip_hash TEXT,\n      expires_at TEXT NOT NULL,\n      consumed_at TEXT,\n      created_at TEXT NOT NULL\n    )",
  "CREATE INDEX IF NOT EXISTS auth_otps_email_idx ON auth_otps(email, created_at DESC)",
  "CREATE INDEX IF NOT EXISTS auth_otps_ip_idx ON auth_otps(request_ip_hash, created_at DESC)",
  "CREATE TABLE IF NOT EXISTS admin_sessions (token_hash TEXT PRIMARY KEY, expires_at TEXT NOT NULL, created_at TEXT NOT NULL, last_seen_at TEXT NOT NULL)",
  "CREATE TABLE IF NOT EXISTS rate_limits (key_hash TEXT PRIMARY KEY, action TEXT NOT NULL, window_started_at TEXT NOT NULL, count INTEGER NOT NULL DEFAULT 0, updated_at TEXT NOT NULL)",
  "CREATE TABLE IF NOT EXISTS notifications (id TEXT PRIMARY KEY, user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE, type TEXT NOT NULL, title TEXT NOT NULL, body TEXT NOT NULL DEFAULT '', link TEXT NOT NULL DEFAULT '/app', read_at TEXT, created_at TEXT NOT NULL)",
  "CREATE INDEX IF NOT EXISTS notifications_user_idx ON notifications(user_id, read_at, created_at DESC)",
  "CREATE TABLE IF NOT EXISTS admin_audit_logs (id TEXT PRIMARY KEY, action TEXT NOT NULL, detail TEXT NOT NULL DEFAULT '', created_at TEXT NOT NULL)",
  "CREATE TABLE IF NOT EXISTS password_reset_requests (id TEXT PRIMARY KEY, user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE, status TEXT NOT NULL DEFAULT 'pending', code_hash TEXT, code_expires_at TEXT, attempts INTEGER NOT NULL DEFAULT 0, created_at TEXT NOT NULL, updated_at TEXT NOT NULL)",
  "CREATE TABLE IF NOT EXISTS risk_events (\n      id TEXT PRIMARY KEY,\n      user_id TEXT,\n      kind TEXT NOT NULL,\n      detail TEXT NOT NULL DEFAULT '',\n      created_at TEXT NOT NULL\n    )"
];
const defaults = {
  feedback_points: '10',
  helpful_bonus: '5',
  post_cost: '50',
  post_duration_hours: '48',
  daily_feedback_limit: '10',
  daily_post_limit: '2',
  max_active_posts: '2',
  pair_daily_limit: '2',
  welcome_points: '20',
  show_demo_posts: '1',
  announcement: 'Beri masukan yang spesifik, kumpulkan poin, lalu tampilkan videomu di feed TemanKlip.',
};

const db = createClient({ url: env.TURSO_DATABASE_URL, authToken: env.TURSO_AUTH_TOKEN });
try {
  await db.batch(schema, 'write');
  const userColumns = await db.execute('PRAGMA table_info(users)');
  const existingColumns = new Set(userColumns.rows.map((row) => String(row.name)));
  const userMigrations = {
    email: 'ALTER TABLE users ADD COLUMN email TEXT COLLATE NOCASE',
    email_verified_at: 'ALTER TABLE users ADD COLUMN email_verified_at TEXT',
    google_sub: 'ALTER TABLE users ADD COLUMN google_sub TEXT',
    auth_provider: "ALTER TABLE users ADD COLUMN auth_provider TEXT NOT NULL DEFAULT 'password'",
    avatar_url: 'ALTER TABLE users ADD COLUMN avatar_url TEXT',
    whatsapp: 'ALTER TABLE users ADD COLUMN whatsapp TEXT',
    social_platform: 'ALTER TABLE users ADD COLUMN social_platform TEXT',
    social_profile_url: 'ALTER TABLE users ADD COLUMN social_profile_url TEXT',
    registration_note: 'ALTER TABLE users ADD COLUMN registration_note TEXT',
    profile_completed_at: 'ALTER TABLE users ADD COLUMN profile_completed_at TEXT',
    review_note: 'ALTER TABLE users ADD COLUMN review_note TEXT',
    reviewed_at: 'ALTER TABLE users ADD COLUMN reviewed_at TEXT',
  };
  for (const [column, statement] of Object.entries(userMigrations)) {
    if (!existingColumns.has(column)) await db.execute(statement);
  }
  const postColumns = await db.execute('PRAGMA table_info(posts)');
  const existingPostColumns = new Set(postColumns.rows.map((row) => String(row.name)));
  const postMigrations = {
    display_session_id: 'ALTER TABLE posts ADD COLUMN display_session_id TEXT',
    session_date: 'ALTER TABLE posts ADD COLUMN session_date TEXT',
    scheduled_start_at: 'ALTER TABLE posts ADD COLUMN scheduled_start_at TEXT',
    scheduled_end_at: 'ALTER TABLE posts ADD COLUMN scheduled_end_at TEXT',
  };
  for (const [column, statement] of Object.entries(postMigrations)) {
    if (!existingPostColumns.has(column)) await db.execute(statement);
  }
  await db.batch([
    'CREATE INDEX IF NOT EXISTS posts_session_idx ON posts(display_session_id, session_date, status)',
    'CREATE UNIQUE INDEX IF NOT EXISTS users_email_unique ON users(email) WHERE email IS NOT NULL',
    'CREATE UNIQUE INDEX IF NOT EXISTS users_google_sub_unique ON users(google_sub) WHERE google_sub IS NOT NULL',
    'CREATE INDEX IF NOT EXISTS users_status_created_idx ON users(status, created_at DESC)',
    'CREATE INDEX IF NOT EXISTS users_whatsapp_idx ON users(whatsapp) WHERE whatsapp IS NOT NULL',
    'CREATE INDEX IF NOT EXISTS sessions_user_idx ON sessions(user_id, expires_at)',
    'CREATE INDEX IF NOT EXISTS posts_user_status_idx ON posts(user_id, status, created_at DESC)',
    'CREATE INDEX IF NOT EXISTS feedback_user_created_idx ON feedback(user_id, created_at DESC)',
    'CREATE INDEX IF NOT EXISTS feedback_normalized_idx ON feedback(user_id, normalized_body)',
    'CREATE INDEX IF NOT EXISTS reports_status_created_idx ON reports(status, created_at DESC)',
  ], 'write');
  const now = new Date().toISOString();
  for (const [key, value] of Object.entries(defaults)) {
    await db.execute({
      sql: 'INSERT OR IGNORE INTO settings(key, value, updated_at) VALUES (?, ?, ?)',
      args: [key, value, now],
    });
  }
  const sessionCount = await db.execute('SELECT COUNT(*) AS total FROM display_sessions');
  if (Number(sessionCount.rows[0]?.total ?? 0) === 0) {
    await db.batch([
      { sql: "INSERT OR IGNORE INTO display_sessions(id, name, start_time, end_time, quota, is_active, created_at, updated_at) VALUES ('session-1', 'Sesi 1', '09:00', '11:00', 20, 1, ?, ?)", args: [now, now] },
      { sql: "INSERT OR IGNORE INTO display_sessions(id, name, start_time, end_time, quota, is_active, created_at, updated_at) VALUES ('session-2', 'Sesi 2', '13:00', '15:00', 20, 1, ?, ?)", args: [now, now] },
      { sql: "INSERT OR IGNORE INTO display_sessions(id, name, start_time, end_time, quota, is_active, created_at, updated_at) VALUES ('session-3', 'Sesi 3', '19:00', '21:00', 30, 1, ?, ?)", args: [now, now] },
    ], 'write');
  }
  const tables = await db.execute(
    "SELECT name FROM sqlite_master WHERE type = 'table' AND name NOT LIKE 'sqlite_%' ORDER BY name",
  );
  console.log('TURSO_INIT_OK');
  console.log(tables.rows.map((row) => String(row.name)).join(', '));
} catch (error) {
  console.error('TURSO_INIT_ERROR');
  console.error(error instanceof Error ? error.message : String(error));
  process.exitCode = 1;
} finally {
  db.close();
}
