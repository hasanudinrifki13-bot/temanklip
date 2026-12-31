import type { Client } from '@libsql/client/web';
import { bytesToBase64Url, cookieValue, getEnv, sha256, verifyPassword } from './db';

export const DEFAULT_ADMIN_USERNAME = 'admin';

export async function getAdminSettings(db: Client): Promise<Record<string, string>> {
  const result = await db.execute({
    sql: `SELECT key, value FROM settings WHERE key LIKE 'admin_%'`,
    args: [],
  });
  const values: Record<string, string> = {};
  for (const row of result.rows) values[String(row.key)] = String(row.value ?? '');
  return values;
}

export async function getAdminUsername(db: Client): Promise<string> {
  const values = await getAdminSettings(db);
  return (values.admin_username || getEnv('ADMIN_USERNAME') || DEFAULT_ADMIN_USERNAME).toLowerCase();
}

export async function verifyAdminPassword(db: Client, password: string): Promise<boolean> {
  if (!password || password.length > 128) return false;
  const values = await getAdminSettings(db);
  if (values.admin_password_hash) return verifyPassword(password, values.admin_password_hash);
  const envPassword = getEnv('ADMIN_PASSWORD');
  if (!envPassword || envPassword.length !== password.length) return false;
  let diff = 0;
  for (let i = 0; i < password.length; i++) diff |= password.charCodeAt(i) ^ envPassword.charCodeAt(i);
  return diff === 0;
}

export async function hasAdminPassword(db: Client): Promise<boolean> {
  const values = await getAdminSettings(db);
  return Boolean(values.admin_password_hash || getEnv('ADMIN_PASSWORD'));
}

export async function createAdminSession(db: Client): Promise<string> {
  const token = bytesToBase64Url(crypto.getRandomValues(new Uint8Array(32)));
  const now = new Date();
  const expires = new Date(now.getTime() + 12 * 60 * 60 * 1000);
  await db.batch([
    { sql: 'DELETE FROM admin_sessions WHERE expires_at <= ?', args: [now.toISOString()] },
    {
      sql: 'INSERT INTO admin_sessions(token_hash, expires_at, created_at, last_seen_at) VALUES (?, ?, ?, ?)',
      args: [await sha256(token), expires.toISOString(), now.toISOString(), now.toISOString()],
    },
  ], 'write');
  return token;
}

export async function isAdmin(request: Request, db: Client): Promise<boolean> {
  const token = cookieValue(request, 'temanklip_admin');
  if (!token) return false;
  const result = await db.execute({
    sql: 'SELECT token_hash FROM admin_sessions WHERE token_hash = ? AND expires_at > ?',
    args: [await sha256(token), new Date().toISOString()],
  });
  return result.rows.length > 0;
}

export async function destroyAdminSession(db: Client, request: Request): Promise<void> {
  const token = cookieValue(request, 'temanklip_admin');
  if (!token) return;
  await db.execute({ sql: 'DELETE FROM admin_sessions WHERE token_hash = ?', args: [await sha256(token)] });
}

export async function revokeAllAdminSessions(db: Client): Promise<void> {
  await db.execute('DELETE FROM admin_sessions');
}

export function adminCookie(request: Request, token: string): string {
  const secure = new URL(request.url).protocol === 'https:' ? '; Secure' : '';
  return `temanklip_admin=${encodeURIComponent(token)}; Path=/; HttpOnly; SameSite=Lax; Max-Age=${12 * 60 * 60}${secure}`;
}

export function clearAdminCookie(request: Request): string {
  const secure = new URL(request.url).protocol === 'https:' ? '; Secure' : '';
  return `temanklip_admin=; Path=/; HttpOnly; SameSite=Lax; Max-Age=0${secure}`;
}
