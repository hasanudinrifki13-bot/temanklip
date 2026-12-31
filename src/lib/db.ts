import { createClient, type Client } from '@libsql/client/web';
import { env as cloudflareEnv } from 'cloudflare:workers';

export type Platform = 'tiktok' | 'youtube' | 'facebook' | 'shopee';

export interface User {
  id: string;
  username: string;
  display_name: string;
  niche: string;
  role: 'user' | 'admin';
  status: 'pending' | 'active' | 'limited' | 'blocked' | 'rejected';
  email?: string | null;
  email_verified_at?: string | null;
  auth_provider?: string | null;
  avatar_url?: string | null;
  whatsapp?: string | null;
  social_platform?: string | null;
  social_profile_url?: string | null;
  profile_completed_at?: string | null;
  created_at: string;
}

export interface Post {
  id: string;
  user_id: string;
  username: string;
  display_name: string;
  platform: Platform;
  url: string;
  normalized_url: string;
  video_id: string;
  title: string;
  niche: string;
  status: string;
  is_demo: number;
  feedback_count: number;
  created_at: string;
  expires_at: string;
  display_session_id?: string | null;
  session_date?: string | null;
  scheduled_start_at?: string | null;
  scheduled_end_at?: string | null;
}

export interface DisplaySession {
  id: string;
  name: string;
  start_time: string;
  end_time: string;
  quota: number;
  is_active: number;
  created_at: string;
  updated_at: string;
}

export interface DisplaySessionOption extends DisplaySession {
  session_date: string;
  starts_at: string;
  ends_at: string;
  booked: number;
  remaining: number;
  state: 'running' | 'upcoming';
  date_label: string;
}

export interface Settings {
  feedback_points: number;
  helpful_bonus: number;
  post_cost: number;
  post_duration_hours: number;
  daily_feedback_limit: number;
  daily_post_limit: number;
  max_active_posts: number;
  pair_daily_limit: number;
  welcome_points: number;
  announcement: string;
}

const DEFAULT_SETTINGS: Settings = {
  feedback_points: 10,
  helpful_bonus: 5,
  post_cost: 50,
  post_duration_hours: 48,
  daily_feedback_limit: 10,
  daily_post_limit: 2,
  max_active_posts: 2,
  pair_daily_limit: 2,
  welcome_points: 20,
  announcement: 'Beri masukan yang spesifik, kumpulkan poin, lalu tampilkan videomu di feed TemanKlip.',
};

let client: Client | null = null;
let initPromise: Promise<void> | null = null;

function readEnv(name: string): string | undefined {
  const fromCloudflare = (cloudflareEnv as Record<string, unknown> | undefined)?.[name];
  if (typeof fromCloudflare === 'string' && fromCloudflare) return fromCloudflare;

  const fromAstro = (import.meta.env as Record<string, unknown> | undefined)?.[name];
  if (typeof fromAstro === 'string' && fromAstro) return fromAstro;

  const proc = (globalThis as { process?: { env?: Record<string, string | undefined> } }).process;
  return proc?.env?.[name];
}

export function getEnv(name: string): string | undefined {
  return readEnv(name);
}

export function getDb(): Client {
  if (client) return client;
  const url = readEnv('TURSO_DATABASE_URL');
  const authToken = readEnv('TURSO_AUTH_TOKEN');
  if (!url || !authToken) {
    throw new Error('TURSO_DATABASE_URL dan TURSO_AUTH_TOKEN belum diatur.');
  }
  client = createClient({ url, authToken });
  return client;
}

export async function ensureDb(): Promise<Client> {
  const db = getDb();
  if (!initPromise) {
    initPromise = initialize(db).catch((error) => {
      initPromise = null;
      throw error;
    });
  }
  await initPromise;
  return db;
}

async function initialize(db: Client) {
  await db.batch([
    `CREATE TABLE IF NOT EXISTS users (
      id TEXT PRIMARY KEY,
      username TEXT NOT NULL UNIQUE COLLATE NOCASE,
      display_name TEXT NOT NULL,
      niche TEXT NOT NULL DEFAULT 'Umum',
      password_hash TEXT NOT NULL,
      role TEXT NOT NULL DEFAULT 'user',
      status TEXT NOT NULL DEFAULT 'active',
      email TEXT COLLATE NOCASE,
      email_verified_at TEXT,
      google_sub TEXT,
      auth_provider TEXT NOT NULL DEFAULT 'password',
      avatar_url TEXT,
      whatsapp TEXT,
      social_platform TEXT,
      social_profile_url TEXT,
      registration_note TEXT,
      profile_completed_at TEXT,
      review_note TEXT,
      reviewed_at TEXT,
      created_at TEXT NOT NULL,
      last_login_at TEXT
    )`,
    `CREATE TABLE IF NOT EXISTS sessions (
      token_hash TEXT PRIMARY KEY,
      user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
      expires_at TEXT NOT NULL,
      created_at TEXT NOT NULL
    )`,
    `CREATE TABLE IF NOT EXISTS posts (
      id TEXT PRIMARY KEY,
      user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
      platform TEXT NOT NULL,
      url TEXT NOT NULL,
      normalized_url TEXT NOT NULL,
      video_id TEXT NOT NULL,
      title TEXT NOT NULL,
      niche TEXT NOT NULL DEFAULT 'Umum',
      status TEXT NOT NULL DEFAULT 'active',
      is_demo INTEGER NOT NULL DEFAULT 0,
      created_at TEXT NOT NULL,
      expires_at TEXT NOT NULL
    )`,
    `DROP INDEX IF EXISTS posts_active_video_unique`,
    `CREATE INDEX IF NOT EXISTS posts_feed_idx ON posts(status, expires_at, created_at DESC)`,
    `CREATE TABLE IF NOT EXISTS display_sessions (
      id TEXT PRIMARY KEY,
      name TEXT NOT NULL,
      start_time TEXT NOT NULL,
      end_time TEXT NOT NULL,
      quota INTEGER NOT NULL DEFAULT 20,
      is_active INTEGER NOT NULL DEFAULT 1,
      created_at TEXT NOT NULL,
      updated_at TEXT NOT NULL
    )`,
    `CREATE TABLE IF NOT EXISTS feedback (
      id TEXT PRIMARY KEY,
      post_id TEXT NOT NULL REFERENCES posts(id) ON DELETE CASCADE,
      user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
      aspect TEXT NOT NULL,
      body TEXT NOT NULL,
      normalized_body TEXT NOT NULL,
      helpful INTEGER NOT NULL DEFAULT 0,
      points_awarded INTEGER NOT NULL DEFAULT 0,
      created_at TEXT NOT NULL,
      UNIQUE(post_id, user_id)
    )`,
    `CREATE TABLE IF NOT EXISTS point_ledger (
      id TEXT PRIMARY KEY,
      user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
      amount INTEGER NOT NULL,
      kind TEXT NOT NULL,
      status TEXT NOT NULL DEFAULT 'available',
      reference_id TEXT,
      idempotency_key TEXT NOT NULL UNIQUE,
      note TEXT NOT NULL DEFAULT '',
      created_at TEXT NOT NULL
    )`,
    `CREATE INDEX IF NOT EXISTS point_ledger_user_idx ON point_ledger(user_id, created_at DESC)`,
    `CREATE TABLE IF NOT EXISTS reports (
      id TEXT PRIMARY KEY,
      post_id TEXT NOT NULL REFERENCES posts(id) ON DELETE CASCADE,
      reporter_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
      reason TEXT NOT NULL,
      status TEXT NOT NULL DEFAULT 'open',
      created_at TEXT NOT NULL,
      UNIQUE(post_id, reporter_id)
    )`,
    `CREATE TABLE IF NOT EXISTS settings (
      key TEXT PRIMARY KEY,
      value TEXT NOT NULL,
      updated_at TEXT NOT NULL
    )`,
    `CREATE TABLE IF NOT EXISTS auth_otps (
      id TEXT PRIMARY KEY,
      email TEXT NOT NULL COLLATE NOCASE,
      code_hash TEXT NOT NULL,
      purpose TEXT NOT NULL,
      display_name TEXT,
      username TEXT,
      niche TEXT,
      attempts INTEGER NOT NULL DEFAULT 0,
      request_ip_hash TEXT,
      expires_at TEXT NOT NULL,
      consumed_at TEXT,
      created_at TEXT NOT NULL
    )`,
    `CREATE INDEX IF NOT EXISTS auth_otps_email_idx ON auth_otps(email, created_at DESC)`,
    `CREATE INDEX IF NOT EXISTS auth_otps_ip_idx ON auth_otps(request_ip_hash, created_at DESC)`,
    `CREATE TABLE IF NOT EXISTS risk_events (
      id TEXT PRIMARY KEY,
      user_id TEXT,
      kind TEXT NOT NULL,
      detail TEXT NOT NULL DEFAULT '',
      created_at TEXT NOT NULL
    )`,
  ], 'write');

  const userColumns = await db.execute('PRAGMA table_info(users)');
  const existingColumns = new Set(userColumns.rows.map((row) => String(row.name)));
  const userMigrations: Record<string, string> = {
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
  const postMigrations: Record<string, string> = {
    display_session_id: 'ALTER TABLE posts ADD COLUMN display_session_id TEXT',
    session_date: 'ALTER TABLE posts ADD COLUMN session_date TEXT',
    scheduled_start_at: 'ALTER TABLE posts ADD COLUMN scheduled_start_at TEXT',
    scheduled_end_at: 'ALTER TABLE posts ADD COLUMN scheduled_end_at TEXT',
  };
  for (const [column, statement] of Object.entries(postMigrations)) {
    if (!existingPostColumns.has(column)) await db.execute(statement);
  }
  await db.batch([
    `CREATE INDEX IF NOT EXISTS posts_session_idx ON posts(display_session_id, session_date, status)`,
    `CREATE UNIQUE INDEX IF NOT EXISTS users_email_unique ON users(email) WHERE email IS NOT NULL`,
    `CREATE UNIQUE INDEX IF NOT EXISTS users_google_sub_unique ON users(google_sub) WHERE google_sub IS NOT NULL`,
  ], 'write');

  const now = new Date().toISOString();
  for (const [key, value] of Object.entries(DEFAULT_SETTINGS)) {
    await db.execute({
      sql: 'INSERT OR IGNORE INTO settings(key, value, updated_at) VALUES (?, ?, ?)',
      args: [key, String(value), now],
    });
  }

  const sessionCount = await db.execute('SELECT COUNT(*) AS total FROM display_sessions');
  if (Number(sessionCount.rows[0]?.total ?? 0) === 0) {
    await db.batch([
      { sql: `INSERT OR IGNORE INTO display_sessions(id, name, start_time, end_time, quota, is_active, created_at, updated_at)
              VALUES ('session-1', 'Sesi 1', '09:00', '11:00', 20, 1, ?, ?)`, args: [now, now] },
      { sql: `INSERT OR IGNORE INTO display_sessions(id, name, start_time, end_time, quota, is_active, created_at, updated_at)
              VALUES ('session-2', 'Sesi 2', '13:00', '15:00', 20, 1, ?, ?)`, args: [now, now] },
      { sql: `INSERT OR IGNORE INTO display_sessions(id, name, start_time, end_time, quota, is_active, created_at, updated_at)
              VALUES ('session-3', 'Sesi 3', '19:00', '21:00', 30, 1, ?, ?)`, args: [now, now] },
    ], 'write');
  }

  const count = await db.execute('SELECT COUNT(*) AS total FROM posts');
  if (Number(count.rows[0]?.total ?? 0) === 0) {
    const systemId = 'temanklip-system';
    const expires = new Date(Date.now() + 365 * 24 * 60 * 60 * 1000).toISOString();
    await db.batch([
      {
        sql: `INSERT OR IGNORE INTO users(id, username, display_name, niche, password_hash, role, status, created_at)
              VALUES (?, 'temanklip', 'TemanKlip', 'Komunitas', '!', 'admin', 'active', ?)`,
        args: [systemId, now],
      },
      {
        sql: `INSERT OR IGNORE INTO posts(id, user_id, platform, url, normalized_url, video_id, title, niche, status, is_demo, created_at, expires_at)
              VALUES ('demo-tiktok', ?, 'tiktok', 'https://www.tiktok.com/', 'https://www.tiktok.com/', 'demo-tiktok', 'Contoh kartu TikTok: hook yang membuat orang berhenti scroll', 'Edukasi', 'active', 1, ?, ?)`,
        args: [systemId, now, expires],
      },
      {
        sql: `INSERT OR IGNORE INTO posts(id, user_id, platform, url, normalized_url, video_id, title, niche, status, is_demo, created_at, expires_at)
              VALUES ('demo-youtube', ?, 'youtube', 'https://www.youtube.com/shorts/', 'https://www.youtube.com/shorts/', 'demo-youtube', 'Contoh kartu YouTube Shorts: tutorial cepat yang mudah diikuti', 'Tutorial', 'active', 1, ?, ?)`,
        args: [systemId, now, expires],
      },
      {
        sql: `INSERT OR IGNORE INTO posts(id, user_id, platform, url, normalized_url, video_id, title, niche, status, is_demo, created_at, expires_at)
              VALUES ('demo-facebook', ?, 'facebook', 'https://www.facebook.com/reel/', 'https://www.facebook.com/reel/', 'demo-facebook', 'Contoh kartu Facebook Reels: cerita komunitas yang hangat', 'Komunitas', 'active', 1, ?, ?)`,
        args: [systemId, now, expires],
      },
      {
        sql: `INSERT OR IGNORE INTO posts(id, user_id, platform, url, normalized_url, video_id, title, niche, status, is_demo, created_at, expires_at)
              VALUES ('demo-shopee', ?, 'shopee', 'https://shopee.co.id/', 'https://shopee.co.id/', 'demo-shopee', 'Contoh kartu Shopee Video: review produk yang jelas dan jujur', 'Affiliate', 'active', 1, ?, ?)`,
        args: [systemId, now, expires],
      },
    ], 'write');
  }
}


const JAKARTA_OFFSET_MS = 7 * 60 * 60 * 1000;

function jakartaDateParts(date = new Date()): { year: number; month: number; day: number } {
  const parts = new Intl.DateTimeFormat('en-CA', {
    timeZone: 'Asia/Jakarta', year: 'numeric', month: '2-digit', day: '2-digit',
  }).formatToParts(date);
  const value = (type: string) => Number(parts.find((part) => part.type === type)?.value);
  return { year: value('year'), month: value('month'), day: value('day') };
}

function jakartaDateTimeToUtc(year: number, month: number, day: number, time: string): Date {
  const [hour, minute] = time.split(':').map(Number);
  return new Date(Date.UTC(year, month - 1, day, hour, minute) - JAKARTA_OFFSET_MS);
}

export function nextDisplaySessionOccurrence(session: DisplaySession, now = new Date()) {
  const today = jakartaDateParts(now);
  let startsAt = jakartaDateTimeToUtc(today.year, today.month, today.day, session.start_time);
  let endsAt = jakartaDateTimeToUtc(today.year, today.month, today.day, session.end_time);
  let date = new Date(Date.UTC(today.year, today.month - 1, today.day));
  let dateLabel = 'Hari ini';
  if (now >= endsAt) {
    date = new Date(date.getTime() + 24 * 60 * 60 * 1000);
    startsAt = jakartaDateTimeToUtc(date.getUTCFullYear(), date.getUTCMonth() + 1, date.getUTCDate(), session.start_time);
    endsAt = jakartaDateTimeToUtc(date.getUTCFullYear(), date.getUTCMonth() + 1, date.getUTCDate(), session.end_time);
    dateLabel = 'Besok';
  }
  return {
    session_date: date.toISOString().slice(0, 10),
    starts_at: startsAt.toISOString(),
    ends_at: endsAt.toISOString(),
    state: now >= startsAt ? 'running' as const : 'upcoming' as const,
    date_label: dateLabel,
  };
}

export async function refreshScheduledPosts(db: Client, now = new Date()): Promise<void> {
  const iso = now.toISOString();
  await db.batch([
    {
      sql: `UPDATE posts SET status = 'expired'
            WHERE display_session_id IS NOT NULL AND status IN ('scheduled', 'active')
              AND scheduled_end_at IS NOT NULL AND scheduled_end_at <= ?`,
      args: [iso],
    },
    {
      sql: `UPDATE posts SET status = 'active'
            WHERE status = 'scheduled' AND scheduled_start_at <= ? AND scheduled_end_at > ?`,
      args: [iso, iso],
    },
  ], 'write');
}

export async function getDisplaySessionOptions(
  db: Client,
  includeInactive = false,
  now = new Date(),
): Promise<DisplaySessionOption[]> {
  await refreshScheduledPosts(db, now);
  const result = await db.execute(
    `SELECT * FROM display_sessions ${includeInactive ? '' : 'WHERE is_active = 1'}
     ORDER BY start_time ASC, name ASC`,
  );
  const options: DisplaySessionOption[] = [];
  for (const row of result.rows) {
    const session = row as unknown as DisplaySession;
    const occurrence = nextDisplaySessionOccurrence(session, now);
    const bookedResult = await db.execute({
      sql: `SELECT COUNT(*) AS total FROM posts
            WHERE display_session_id = ? AND session_date = ?
              AND status IN ('scheduled', 'active') AND is_demo = 0`,
      args: [session.id, occurrence.session_date],
    });
    const booked = Number(bookedResult.rows[0]?.total ?? 0);
    options.push({
      ...session,
      quota: Number(session.quota),
      is_active: Number(session.is_active),
      ...occurrence,
      booked,
      remaining: Math.max(0, Number(session.quota) - booked),
    });
  }
  return options;
}

export async function getSettings(db: Client): Promise<Settings> {
  const result = await db.execute('SELECT key, value FROM settings');
  const values = { ...DEFAULT_SETTINGS } as Record<string, string | number>;
  for (const row of result.rows) {
    const key = String(row.key);
    if (key in values) {
      values[key] = key === 'announcement' ? String(row.value) : Number(row.value);
    }
  }
  return values as unknown as Settings;
}

export async function getBalance(db: Client, userId: string): Promise<number> {
  const result = await db.execute({
    sql: `SELECT COALESCE(SUM(amount), 0) AS balance
          FROM point_ledger WHERE user_id = ? AND status = 'available'`,
    args: [userId],
  });
  return Number(result.rows[0]?.balance ?? 0);
}

export function json(data: unknown, status = 200): Response {
  return new Response(JSON.stringify(data), {
    status,
    headers: {
      'content-type': 'application/json; charset=utf-8',
      'cache-control': 'no-store',
    },
  });
}

export async function readJson(request: Request): Promise<Record<string, unknown>> {
  try {
    const value = await request.json();
    return value && typeof value === 'object' ? value as Record<string, unknown> : {};
  } catch {
    return {};
  }
}

export function bytesToBase64Url(bytes: Uint8Array): string {
  let binary = '';
  for (const byte of bytes) binary += String.fromCharCode(byte);
  return btoa(binary).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/g, '');
}

export function base64UrlToBytes(value: string): Uint8Array {
  const normalized = value.replace(/-/g, '+').replace(/_/g, '/');
  const padded = normalized.padEnd(Math.ceil(normalized.length / 4) * 4, '=');
  const binary = atob(padded);
  return Uint8Array.from(binary, (char) => char.charCodeAt(0));
}

export async function sha256(value: string): Promise<string> {
  const digest = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(value));
  return bytesToBase64Url(new Uint8Array(digest));
}

export async function hashPassword(password: string): Promise<string> {
  const salt = crypto.getRandomValues(new Uint8Array(16));
  const key = await crypto.subtle.importKey('raw', new TextEncoder().encode(password), 'PBKDF2', false, ['deriveBits']);
  const bits = await crypto.subtle.deriveBits(
    { name: 'PBKDF2', salt, iterations: 120_000, hash: 'SHA-256' },
    key,
    256,
  );
  return `pbkdf2$120000$${bytesToBase64Url(salt)}$${bytesToBase64Url(new Uint8Array(bits))}`;
}

export async function verifyPassword(password: string, stored: string): Promise<boolean> {
  const [scheme, iterationsText, saltText, hashText] = stored.split('$');
  if (scheme !== 'pbkdf2' || !saltText || !hashText) return false;
  const iterations = Number(iterationsText) || 120_000;
  const salt = base64UrlToBytes(saltText);
  const key = await crypto.subtle.importKey('raw', new TextEncoder().encode(password), 'PBKDF2', false, ['deriveBits']);
  const bits = await crypto.subtle.deriveBits(
    { name: 'PBKDF2', salt, iterations, hash: 'SHA-256' },
    key,
    256,
  );
  const actual = bytesToBase64Url(new Uint8Array(bits));
  if (actual.length !== hashText.length) return false;
  let diff = 0;
  for (let i = 0; i < actual.length; i++) diff |= actual.charCodeAt(i) ^ hashText.charCodeAt(i);
  return diff === 0;
}

export async function createSession(db: Client, userId: string): Promise<string> {
  const token = bytesToBase64Url(crypto.getRandomValues(new Uint8Array(32)));
  const now = new Date();
  const expires = new Date(now.getTime() + 30 * 24 * 60 * 60 * 1000);
  await db.execute({
    sql: 'INSERT INTO sessions(token_hash, user_id, expires_at, created_at) VALUES (?, ?, ?, ?)',
    args: [await sha256(token), userId, expires.toISOString(), now.toISOString()],
  });
  return token;
}

export function sessionCookie(token: string, request: Request): string {
  const secure = new URL(request.url).protocol === 'https:' ? '; Secure' : '';
  return `temanklip_session=${encodeURIComponent(token)}; Path=/; HttpOnly; SameSite=Lax; Max-Age=${30 * 24 * 60 * 60}${secure}`;
}

export function clearSessionCookie(request: Request): string {
  const secure = new URL(request.url).protocol === 'https:' ? '; Secure' : '';
  return `temanklip_session=; Path=/; HttpOnly; SameSite=Lax; Max-Age=0${secure}`;
}

export function cookieValue(request: Request, name: string): string | null {
  const header = request.headers.get('cookie') ?? '';
  for (const part of header.split(';')) {
    const [key, ...rest] = part.trim().split('=');
    if (key === name) return decodeURIComponent(rest.join('='));
  }
  return null;
}

export async function getCurrentUser(db: Client, request: Request): Promise<User | null> {
  const token = cookieValue(request, 'temanklip_session');
  if (!token) return null;
  const result = await db.execute({
    sql: `SELECT u.id, u.username, u.display_name, u.niche, u.role, u.status, u.email, u.email_verified_at, u.auth_provider, u.avatar_url, u.whatsapp, u.social_platform, u.social_profile_url, u.profile_completed_at, u.created_at
          FROM sessions s JOIN users u ON u.id = s.user_id
          WHERE s.token_hash = ? AND s.expires_at > ? AND u.status IN ('active', 'limited')`,
    args: [await sha256(token), new Date().toISOString()],
  });
  const row = result.rows[0];
  return row ? row as unknown as User : null;
}

export async function destroySession(db: Client, request: Request) {
  const token = cookieValue(request, 'temanklip_session');
  if (!token) return;
  await db.execute({
    sql: 'DELETE FROM sessions WHERE token_hash = ?',
    args: [await sha256(token)],
  });
}

export interface ParsedVideo {
  platform: Platform;
  url: string;
  normalizedUrl: string;
  videoId: string;
  embedUrl: string | null;
}

export function parseVideoUrl(input: string): ParsedVideo | null {
  let url: URL;
  try {
    url = new URL(input.trim());
  } catch {
    return null;
  }
  if (!['http:', 'https:'].includes(url.protocol)) return null;
  const host = url.hostname.toLowerCase().replace(/^www\./, '');
  const path = url.pathname.replace(/\/+$/, '') || '/';

  if (host === 'youtu.be' || host.endsWith('youtube.com') || host.endsWith('youtube-nocookie.com')) {
    let id = '';
    if (host === 'youtu.be') id = path.split('/').filter(Boolean)[0] ?? '';
    else if (path.startsWith('/shorts/') || path.startsWith('/live/') || path.startsWith('/embed/')) id = path.split('/')[2] ?? '';
    else id = url.searchParams.get('v') ?? '';
    if (!/^[A-Za-z0-9_-]{6,20}$/.test(id)) return null;
    return {
      platform: 'youtube',
      url: url.toString(),
      normalizedUrl: `https://www.youtube.com/shorts/${id}`,
      videoId: id,
      embedUrl: `https://www.youtube-nocookie.com/embed/${id}?rel=0&playsinline=1`,
    };
  }

  if (host.endsWith('tiktok.com')) {
    const match = path.match(/\/video\/(\d{8,30})/);
    const shortId = path.split('/').filter(Boolean).join('-');
    const id = match?.[1] ?? (shortId ? `short-${shortId}` : '');
    if (!id) return null;
    return {
      platform: 'tiktok',
      url: url.toString(),
      normalizedUrl: match ? `https://www.tiktok.com/video/${id}` : `https://${host}${path}`,
      videoId: id,
      embedUrl: match ? `https://www.tiktok.com/player/v1/${id}?description=1&music_info=1` : null,
    };
  }

  if (host.endsWith('facebook.com') || host === 'fb.watch' || host.endsWith('fb.com')) {
    const match = path.match(/\/(?:reel|videos|watch)\/(\d{5,30})/) ?? path.match(/\/(\d{8,30})$/);
    const id = match?.[1] ?? url.searchParams.get('v') ?? path.split('/').filter(Boolean).join('-');
    if (!id) return null;
    const normalizedUrl = `https://${host}${path}`;
    return {
      platform: 'facebook',
      url: url.toString(),
      normalizedUrl,
      videoId: id,
      embedUrl: `https://www.facebook.com/plugins/video.php?href=${encodeURIComponent(normalizedUrl)}&show_text=false&width=420`,
    };
  }

  if (host.endsWith('shopee.co.id') || host.endsWith('shopee.com') || host.endsWith('shp.ee') || host.includes('shopee.')) {
    const id = path.split('/').filter(Boolean).join('-') || host;
    if (!id) return null;
    return {
      platform: 'shopee',
      url: url.toString(),
      normalizedUrl: `https://${host}${path}`,
      videoId: id.slice(0, 180),
      embedUrl: null,
    };
  }

  return null;
}

export function embedUrlFor(post: Pick<Post, 'platform' | 'video_id' | 'normalized_url' | 'is_demo'>): string | null {
  if (post.is_demo) return null;
  if (post.platform === 'youtube') return `https://www.youtube-nocookie.com/embed/${post.video_id}?rel=0&playsinline=1`;
  if (post.platform === 'tiktok' && /^\d+$/.test(post.video_id)) {
    return `https://www.tiktok.com/player/v1/${post.video_id}?description=1&music_info=1`;
  }
  if (post.platform === 'facebook') {
    return `https://www.facebook.com/plugins/video.php?href=${encodeURIComponent(post.normalized_url)}&show_text=false&width=420`;
  }
  return null;
}

export function normalizeText(value: string): string {
  return value.toLowerCase().normalize('NFKD').replace(/[^a-z0-9\s]/g, ' ').replace(/\s+/g, ' ').trim();
}

export function startOfTodayIso(): string {
  const now = new Date();
  const jakarta = new Date(now.toLocaleString('en-US', { timeZone: 'Asia/Jakarta' }));
  jakarta.setHours(0, 0, 0, 0);
  return new Date(jakarta.getTime() - 7 * 60 * 60 * 1000).toISOString();
}
