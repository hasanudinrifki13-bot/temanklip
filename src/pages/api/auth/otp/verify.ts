import type { APIRoute } from 'astro';
import {
  hashOtp,
  isValidEmail,
  loginOrCreateVerifiedUser,
  normalizeEmail,
  timingSafeEqual,
} from '../../../../lib/auth';
import { ensureDb, json, readJson } from '../../../../lib/db';

export const prerender = false;

export const POST: APIRoute = async ({ request }) => {
  try {
    const body = await readJson(request);
    const email = normalizeEmail(body.email);
    const code = String(body.code ?? '').trim();
    if (!isValidEmail(email) || !/^\d{6}$/.test(code)) {
      return json({ error: 'Email atau kode OTP tidak valid.' }, 400);
    }

    const db = await ensureDb();
    const result = await db.execute({
      sql: `SELECT * FROM auth_otps
            WHERE email = ? AND consumed_at IS NULL
            ORDER BY created_at DESC LIMIT 1`,
      args: [email],
    });
    const otp = result.rows[0];
    if (!otp) return json({ error: 'Kode OTP tidak ditemukan. Minta kode baru.' }, 400);
    if (new Date(String(otp.expires_at)).getTime() <= Date.now()) {
      await db.execute({
        sql: 'UPDATE auth_otps SET consumed_at = ? WHERE id = ?',
        args: [new Date().toISOString(), String(otp.id)],
      });
      return json({ error: 'Kode OTP sudah kedaluwarsa. Minta kode baru.' }, 400);
    }
    if (Number(otp.attempts ?? 0) >= 5) {
      return json({ error: 'Kode OTP sudah terlalu sering dicoba. Minta kode baru.' }, 429);
    }

    await db.execute({
      sql: 'UPDATE auth_otps SET attempts = attempts + 1 WHERE id = ?',
      args: [String(otp.id)],
    });

    const expectedHash = await hashOtp(email, code);
    if (!timingSafeEqual(expectedHash, String(otp.code_hash))) {
      const remaining = Math.max(0, 4 - Number(otp.attempts ?? 0));
      return json({ error: `Kode OTP salah. Sisa percobaan: ${remaining}.` }, 401);
    }

    await db.execute({
      sql: 'UPDATE auth_otps SET consumed_at = ? WHERE id = ? AND consumed_at IS NULL',
      args: [new Date().toISOString(), String(otp.id)],
    });

    const fallbackName = email.split('@')[0].replace(/[._-]+/g, ' ').trim() || 'Member TemanKlip';
    const session = await loginOrCreateVerifiedUser(db, request, {
      email,
      displayName: otp.display_name ? String(otp.display_name) : fallbackName,
      username: otp.username ? String(otp.username) : undefined,
      niche: otp.niche ? String(otp.niche) : 'Umum',
      provider: 'email',
    });

    return new Response(JSON.stringify({
      user: session.user,
      balance: session.balance,
      message: 'Email berhasil diverifikasi. Selamat datang di TemanKlip.',
    }), {
      headers: {
        'content-type': 'application/json; charset=utf-8',
        'cache-control': 'no-store',
        'set-cookie': session.cookie,
      },
    });
  } catch (error) {
    console.error(error);
    return json({ error: error instanceof Error ? error.message : 'Verifikasi OTP gagal.' }, 500);
  }
};
