import type { APIRoute } from 'astro';
import {
  authProviders,
  hashOtp,
  isValidEmail,
  normalizeEmail,
  randomOtp,
  requestIpHash,
  sendOtpEmail,
} from '../../../../lib/auth';
import { ensureDb, json, readJson } from '../../../../lib/db';

export const prerender = false;

export const POST: APIRoute = async ({ request }) => {
  try {
    if (!authProviders().email_otp) {
      return json({ error: 'OTP email belum aktif. Admin perlu mengatur RESEND_API_KEY, EMAIL_FROM, dan SESSION_SECRET.' }, 503);
    }

    const body = await readJson(request);
    const email = normalizeEmail(body.email);
    const purpose = body.purpose === 'register' ? 'register' : 'login';
    const displayName = String(body.display_name ?? '').trim().slice(0, 60);
    const username = String(body.username ?? '').trim().toLowerCase();
    const niche = String(body.niche ?? 'Umum').trim().slice(0, 40) || 'Umum';

    if (!isValidEmail(email)) return json({ error: 'Masukkan alamat email yang valid.' }, 400);
    if (purpose === 'register') {
      if (displayName.length < 2) return json({ error: 'Nama tampilan minimal 2 karakter.' }, 400);
      if (!/^[a-z0-9_]{3,24}$/.test(username)) {
        return json({ error: 'Username harus 3-24 karakter: huruf kecil, angka, atau underscore.' }, 400);
      }
    }

    const db = await ensureDb();
    const now = Date.now();
    const oneMinuteAgo = new Date(now - 60_000).toISOString();
    const oneHourAgo = new Date(now - 60 * 60_000).toISOString();
    const ipHash = await requestIpHash(request);

    const [recentEmail, hourlyEmail, hourlyIp] = await Promise.all([
      db.execute({
        sql: 'SELECT id FROM auth_otps WHERE email = ? AND created_at > ? LIMIT 1',
        args: [email, oneMinuteAgo],
      }),
      db.execute({
        sql: 'SELECT COUNT(*) AS total FROM auth_otps WHERE email = ? AND created_at > ?',
        args: [email, oneHourAgo],
      }),
      db.execute({
        sql: 'SELECT COUNT(*) AS total FROM auth_otps WHERE request_ip_hash = ? AND created_at > ?',
        args: [ipHash, oneHourAgo],
      }),
    ]);

    if (recentEmail.rows.length) {
      return json({ error: 'Kode baru saja dikirim. Tunggu 60 detik sebelum meminta lagi.' }, 429);
    }
    if (Number(hourlyEmail.rows[0]?.total ?? 0) >= 5 || Number(hourlyIp.rows[0]?.total ?? 0) >= 20) {
      return json({ error: 'Terlalu banyak permintaan kode. Coba lagi nanti.' }, 429);
    }

    if (purpose === 'register') {
      const [existingEmail, existingUsername] = await Promise.all([
        db.execute({ sql: 'SELECT id FROM users WHERE email = ? LIMIT 1', args: [email] }),
        db.execute({ sql: 'SELECT id FROM users WHERE username = ? LIMIT 1', args: [username] }),
      ]);
      if (existingEmail.rows.length) return json({ error: 'Email sudah terdaftar. Gunakan tab Masuk.' }, 409);
      if (existingUsername.rows.length) return json({ error: 'Username sudah dipakai. Pilih username lain.' }, 409);
    }

    const code = randomOtp();
    const otpId = crypto.randomUUID();
    const createdAt = new Date(now).toISOString();
    const expiresAt = new Date(now + 10 * 60_000).toISOString();
    await db.execute({
      sql: `INSERT INTO auth_otps(
              id, email, code_hash, purpose, display_name, username, niche,
              attempts, request_ip_hash, expires_at, created_at
            ) VALUES (?, ?, ?, ?, ?, ?, ?, 0, ?, ?, ?)`,
      args: [
        otpId,
        email,
        await hashOtp(email, code),
        purpose,
        displayName || null,
        username || null,
        niche,
        ipHash,
        expiresAt,
        createdAt,
      ],
    });

    try {
      await sendOtpEmail(email, code);
    } catch (error) {
      await db.execute({
        sql: 'UPDATE auth_otps SET consumed_at = ? WHERE id = ?',
        args: [new Date().toISOString(), otpId],
      });
      throw error;
    }

    return json({
      message: 'Kode OTP sudah dikirim ke email kamu. Periksa inbox atau folder spam.',
      expires_in_seconds: 600,
      resend_after_seconds: 60,
    });
  } catch (error) {
    console.error(error);
    return json({ error: error instanceof Error ? error.message : 'Kode OTP gagal dikirim.' }, 500);
  }
};
