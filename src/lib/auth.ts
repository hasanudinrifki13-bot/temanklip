import type { Client } from '@libsql/client/web';
import {
  base64UrlToBytes,
  bytesToBase64Url,
  createSession,
  getBalance,
  getEnv,
  getSettings,
  sessionCookie,
  sha256,
} from './db';

export interface VerifiedIdentity {
  email: string;
  displayName: string;
  username?: string;
  niche?: string;
  provider: 'email' | 'google';
  googleSub?: string;
  avatarUrl?: string | null;
}

export function normalizeEmail(value: unknown): string {
  return String(value ?? '').trim().toLowerCase();
}

export function isValidEmail(email: string): boolean {
  return email.length <= 254 && /^[^\s@]+@[^\s@]+\.[^\s@]{2,}$/.test(email);
}

export function authProviders() {
  return {
    google: Boolean(getEnv('GOOGLE_CLIENT_ID') && getEnv('GOOGLE_CLIENT_SECRET')),
    email_otp: Boolean(getEnv('RESEND_API_KEY') && getEnv('EMAIL_FROM') && getEnv('SESSION_SECRET')),
  };
}

export function randomToken(bytes = 32): string {
  return bytesToBase64Url(crypto.getRandomValues(new Uint8Array(bytes)));
}

export function randomOtp(): string {
  const value = crypto.getRandomValues(new Uint32Array(1))[0] % 1_000_000;
  return String(value).padStart(6, '0');
}

async function hmacSha256(secret: string, value: string): Promise<string> {
  const key = await crypto.subtle.importKey(
    'raw',
    new TextEncoder().encode(secret),
    { name: 'HMAC', hash: 'SHA-256' },
    false,
    ['sign'],
  );
  const signature = await crypto.subtle.sign('HMAC', key, new TextEncoder().encode(value));
  return bytesToBase64Url(new Uint8Array(signature));
}

export async function hashOtp(email: string, code: string): Promise<string> {
  const secret = getEnv('SESSION_SECRET');
  if (!secret) throw new Error('SESSION_SECRET belum diatur untuk OTP email.');
  return hmacSha256(secret, `temanklip-otp:${email}:${code}`);
}

export function timingSafeEqual(a: string, b: string): boolean {
  if (a.length !== b.length) return false;
  let diff = 0;
  for (let i = 0; i < a.length; i++) diff |= a.charCodeAt(i) ^ b.charCodeAt(i);
  return diff === 0;
}

export async function requestIpHash(request: Request): Promise<string> {
  const ip = request.headers.get('cf-connecting-ip')
    ?? request.headers.get('x-forwarded-for')?.split(',')[0]?.trim()
    ?? 'unknown';
  const secret = getEnv('SESSION_SECRET') ?? 'temanklip-local';
  return hmacSha256(secret, `temanklip-ip:${ip}`);
}

export async function sendOtpEmail(email: string, code: string): Promise<void> {
  const apiKey = getEnv('RESEND_API_KEY');
  const from = getEnv('EMAIL_FROM');
  if (!apiKey || !from) {
    throw new Error('OTP email belum aktif. Atur RESEND_API_KEY dan EMAIL_FROM di environment.');
  }

  const response = await fetch('https://api.resend.com/emails', {
    method: 'POST',
    headers: {
      authorization: `Bearer ${apiKey}`,
      'content-type': 'application/json',
    },
    body: JSON.stringify({
      from,
      to: [email],
      subject: `${code} adalah kode masuk TemanKlip`,
      text: `Kode masuk TemanKlip kamu adalah ${code}. Kode ini berlaku 10 menit dan hanya bisa dipakai sekali. Jika kamu tidak meminta kode ini, abaikan email ini.`,
      html: `<div style="font-family:Arial,sans-serif;max-width:520px;margin:auto;padding:28px;color:#111827"><h1 style="color:#a63a56;margin:0 0 12px">TemanKlip</h1><p>Gunakan kode berikut untuk masuk atau daftar:</p><p style="font-size:36px;font-weight:800;letter-spacing:8px;margin:24px 0;color:#8c2d46">${code}</p><p>Kode berlaku <strong>10 menit</strong> dan hanya bisa dipakai sekali.</p><p style="color:#6b7280">Jika kamu tidak meminta kode ini, abaikan email ini. Jangan berikan kode kepada siapa pun.</p></div>`,
    }),
  });

  if (!response.ok) {
    console.error('Resend OTP error', response.status, await response.text().catch(() => ''));
    throw new Error('Email OTP gagal dikirim. Periksa konfigurasi pengirim email.');
  }
}

function usernameBase(email: string, displayName: string): string {
  const source = email.split('@')[0] || displayName;
  const cleaned = source
    .toLowerCase()
    .normalize('NFKD')
    .replace(/[^a-z0-9_]+/g, '_')
    .replace(/^_+|_+$/g, '')
    .slice(0, 20);
  return cleaned.length >= 3 ? cleaned : `member_${cleaned || 'klip'}`.slice(0, 24);
}

async function uniqueUsername(db: Client, preferred: string): Promise<string> {
  const base = preferred.slice(0, 24);
  for (let attempt = 0; attempt < 30; attempt++) {
    const candidate = attempt === 0
      ? base
      : `${base.slice(0, Math.max(3, 23 - String(attempt).length))}_${attempt + 1}`;
    const existing = await db.execute({
      sql: 'SELECT id FROM users WHERE username = ?',
      args: [candidate],
    });
    if (!existing.rows.length) return candidate;
  }
  return `${base.slice(0, 15)}_${randomToken(4).toLowerCase().replace(/[^a-z0-9]/g, '').slice(0, 7)}`;
}

export async function loginOrCreateVerifiedUser(
  db: Client,
  request: Request,
  identity: VerifiedIdentity,
) {
  const email = normalizeEmail(identity.email);
  if (!isValidEmail(email)) throw new Error('Email tidak valid.');

  let existing = identity.googleSub
    ? await db.execute({
        sql: 'SELECT * FROM users WHERE google_sub = ? OR email = ? ORDER BY CASE WHEN google_sub = ? THEN 0 ELSE 1 END LIMIT 1',
        args: [identity.googleSub, email, identity.googleSub],
      })
    : await db.execute({
        sql: 'SELECT * FROM users WHERE email = ? LIMIT 1',
        args: [email],
      });

  const now = new Date().toISOString();
  let user = existing.rows[0];

  if (user) {
    if (String(user.status) === 'pending') throw new Error('Pendaftaranmu masih menunggu verifikasi admin.');
    if (String(user.status) === 'rejected') throw new Error('Pendaftaranmu belum diterima admin.');
    if (String(user.status) === 'blocked') throw new Error('Akun ini diblokir. Hubungi admin TemanKlip.');
    await db.execute({
      sql: `UPDATE users
            SET email = ?, email_verified_at = COALESCE(email_verified_at, ?),
                google_sub = COALESCE(google_sub, ?),
                auth_provider = CASE WHEN auth_provider = 'password' THEN ? ELSE auth_provider END,
                avatar_url = COALESCE(?, avatar_url), last_login_at = ?
            WHERE id = ?`,
      args: [
        email,
        now,
        identity.googleSub ?? null,
        identity.provider,
        identity.avatarUrl ?? null,
        now,
        String(user.id),
      ],
    });
    const refreshed = await db.execute({ sql: 'SELECT * FROM users WHERE id = ?', args: [String(user.id)] });
    user = refreshed.rows[0];
  } else {
    const preferredUsername = identity.username?.trim().toLowerCase() || usernameBase(email, identity.displayName);
    if (!/^[a-z0-9_]{3,24}$/.test(preferredUsername)) {
      throw new Error('Username harus 3-24 karakter: huruf kecil, angka, atau underscore.');
    }
    const username = identity.username
      ? preferredUsername
      : await uniqueUsername(db, preferredUsername);
    if (identity.username) {
      const taken = await db.execute({ sql: 'SELECT id FROM users WHERE username = ?', args: [username] });
      if (taken.rows.length) throw new Error('Username sudah dipakai. Pilih username lain.');
    }

    const userId = crypto.randomUUID();
    const displayName = identity.displayName.trim().slice(0, 60) || username;
    const niche = identity.niche?.trim().slice(0, 40) || 'Umum';
    await db.execute({
      sql: `INSERT INTO users(
              id, username, display_name, niche, password_hash, role, status,
              email, email_verified_at, google_sub, auth_provider, avatar_url,
              created_at, last_login_at
            ) VALUES (?, ?, ?, ?, ?, 'user', 'pending', ?, ?, ?, ?, ?, ?, ?)`,
      args: [
        userId,
        username,
        displayName,
        niche,
        `!${identity.provider}:${crypto.randomUUID()}`,
        email,
        now,
        identity.googleSub ?? null,
        identity.provider,
        identity.avatarUrl ?? null,
        now,
        now,
      ],
    });
    throw new Error('Pendaftaran berhasil dikirim dan menunggu verifikasi admin.');
    const created = await db.execute({ sql: 'SELECT * FROM users WHERE id = ?', args: [userId] });
    user = created.rows[0];
  }

  const token = await createSession(db, String(user.id));
  return {
    user: {
      id: String(user.id),
      username: String(user.username),
      display_name: String(user.display_name),
      niche: String(user.niche),
      role: String(user.role),
      status: String(user.status),
      email: String(user.email ?? email),
      email_verified_at: user.email_verified_at ? String(user.email_verified_at) : now,
      auth_provider: String(user.auth_provider ?? identity.provider),
      avatar_url: user.avatar_url ? String(user.avatar_url) : identity.avatarUrl ?? null,
      created_at: String(user.created_at),
    },
    balance: await getBalance(db, String(user.id)),
    cookie: sessionCookie(token, request),
  };
}

export function temporaryCookie(name: string, value: string, request: Request, maxAge = 600): string {
  const secure = new URL(request.url).protocol === 'https:' ? '; Secure' : '';
  return `${name}=${encodeURIComponent(value)}; Path=/api/auth; HttpOnly; SameSite=Lax; Max-Age=${maxAge}${secure}`;
}

export function clearTemporaryCookie(name: string, request: Request): string {
  const secure = new URL(request.url).protocol === 'https:' ? '; Secure' : '';
  return `${name}=; Path=/api/auth; HttpOnly; SameSite=Lax; Max-Age=0${secure}`;
}

export async function pkceChallenge(verifier: string): Promise<string> {
  return sha256(verifier);
}

interface GoogleClaims {
  iss?: string;
  aud?: string;
  sub?: string;
  email?: string;
  email_verified?: boolean | string;
  name?: string;
  picture?: string;
  nonce?: string;
  exp?: number;
}

let googleJwksCache: { expiresAt: number; keys: JsonWebKey[] } | null = null;

function decodeJwtPart(value: string): Record<string, unknown> {
  return JSON.parse(new TextDecoder().decode(base64UrlToBytes(value))) as Record<string, unknown>;
}

async function googleJwks(): Promise<JsonWebKey[]> {
  if (googleJwksCache && googleJwksCache.expiresAt > Date.now()) return googleJwksCache.keys;
  const response = await fetch('https://www.googleapis.com/oauth2/v3/certs');
  if (!response.ok) throw new Error('Kunci verifikasi Google tidak bisa dimuat.');
  const data = await response.json() as { keys?: JsonWebKey[] };
  const keys = data.keys ?? [];
  googleJwksCache = { expiresAt: Date.now() + 60 * 60 * 1000, keys };
  return keys;
}

export async function verifyGoogleIdToken(idToken: string, expectedNonce: string): Promise<GoogleClaims> {
  const parts = idToken.split('.');
  if (parts.length !== 3) throw new Error('Token Google tidak valid.');
  const header = decodeJwtPart(parts[0]) as { kid?: string; alg?: string };
  const claims = decodeJwtPart(parts[1]) as GoogleClaims;
  if (header.alg !== 'RS256' || !header.kid) throw new Error('Token Google tidak valid.');

  const jwk = (await googleJwks()).find((key) => (key as JsonWebKey & { kid?: string }).kid === header.kid);
  if (!jwk) throw new Error('Kunci verifikasi Google tidak ditemukan.');
  const key = await crypto.subtle.importKey(
    'jwk',
    jwk,
    { name: 'RSASSA-PKCS1-v1_5', hash: 'SHA-256' },
    false,
    ['verify'],
  );
  const valid = await crypto.subtle.verify(
    'RSASSA-PKCS1-v1_5',
    key,
    base64UrlToBytes(parts[2]),
    new TextEncoder().encode(`${parts[0]}.${parts[1]}`),
  );
  if (!valid) throw new Error('Tanda tangan token Google tidak valid.');

  const clientId = getEnv('GOOGLE_CLIENT_ID');
  if (!clientId || claims.aud !== clientId) throw new Error('Token Google bukan untuk TemanKlip.');
  if (!['https://accounts.google.com', 'accounts.google.com'].includes(String(claims.iss))) {
    throw new Error('Penerbit token Google tidak valid.');
  }
  if (!claims.exp || claims.exp * 1000 <= Date.now()) throw new Error('Token Google sudah kedaluwarsa.');
  if (claims.nonce !== expectedNonce) throw new Error('Sesi login Google tidak cocok. Coba lagi.');
  if (!claims.sub || !claims.email || !(claims.email_verified === true || claims.email_verified === 'true')) {
    throw new Error('Email Google belum terverifikasi.');
  }
  return claims;
}
