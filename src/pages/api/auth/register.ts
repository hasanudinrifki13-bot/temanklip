import type { APIRoute } from 'astro';
import { ensureDb, hashPassword, json, readJson } from '../../../lib/db';

export const prerender = false;

function normalizeWhatsapp(value: string): string {
  let digits = value.replace(/\D/g, '');
  if (digits.startsWith('0')) digits = `62${digits.slice(1)}`;
  return digits;
}

export const POST: APIRoute = async ({ request }) => {
  try {
    const body = await readJson(request);
    if (String(body.website ?? '').trim()) {
      return json({ message: 'Pendaftaran diterima dan menunggu verifikasi admin.' }, 201);
    }

    const username = String(body.username ?? '').trim().toLowerCase();
    const displayName = String(body.display_name ?? '').trim();
    const email = String(body.email ?? '').trim().toLowerCase();
    const whatsapp = normalizeWhatsapp(String(body.whatsapp ?? ''));
    const niche = 'Umum';
    const registrationNote = String(body.registration_note ?? '').trim().slice(0, 500);
    const password = String(body.password ?? '');

    if (!/^[a-z0-9_]{3,24}$/.test(username)) {
      return json({ error: 'Username harus 3-24 karakter: huruf kecil, angka, atau underscore.' }, 400);
    }
    if (displayName.length < 2 || displayName.length > 60) {
      return json({ error: 'Nama tampilan harus 2-60 karakter.' }, 400);
    }
    if (!/^[^\s@]+@[^\s@]+\.[^\s@]{2,}$/.test(email)) {
      return json({ error: 'Masukkan alamat email yang valid untuk dihubungi admin.' }, 400);
    }
    if (!/^62\d{8,14}$/.test(whatsapp)) {
      return json({ error: 'Nomor WhatsApp tidak valid. Contoh: 081234567890.' }, 400);
    }
    if (password.length < 8) {
      return json({ error: 'Password minimal 8 karakter.' }, 400);
    }

    const db = await ensureDb();
    const existingResult = await db.execute({
      sql: `SELECT id, username, email, status FROM users
            WHERE username = ? OR email = ? OR whatsapp = ?
            ORDER BY created_at DESC LIMIT 1`,
      args: [username, email, whatsapp],
    });
    const existing = existingResult.rows[0];
    const now = new Date().toISOString();
    const passwordHash = await hashPassword(password);

    if (existing && String(existing.status) !== 'rejected') {
      if (String(existing.status) === 'pending') {
        return json({ error: 'Pendaftaran dengan username/email/WhatsApp ini sudah menunggu verifikasi admin.' }, 409);
      }
      return json({ error: 'Username, email, atau WhatsApp sudah terdaftar.' }, 409);
    }

    if (existing) {
      await db.execute({
        sql: `UPDATE users SET
                username = ?, display_name = ?, niche = ?, password_hash = ?,
                status = 'pending', email = ?, email_verified_at = NULL,
                auth_provider = 'manual', whatsapp = ?, social_platform = NULL,
                social_profile_url = NULL, profile_completed_at = NULL,
                registration_note = ?, review_note = NULL,
                reviewed_at = NULL, created_at = ?, last_login_at = NULL
              WHERE id = ?`,
        args: [
          username, displayName, niche, passwordHash, email, whatsapp,
          registrationNote || null, now,
          String(existing.id),
        ],
      });
      await db.execute({ sql: 'DELETE FROM sessions WHERE user_id = ?', args: [String(existing.id)] });
    } else {
      await db.execute({
        sql: `INSERT INTO users(
                id, username, display_name, niche, password_hash, role, status,
                email, auth_provider, whatsapp, registration_note, created_at
              ) VALUES (?, ?, ?, ?, ?, 'user', 'pending', ?, 'manual', ?, ?, ?)`,
        args: [
          crypto.randomUUID(), username, displayName, niche, passwordHash,
          email, whatsapp, registrationNote || null, now,
        ],
      });
    }

    return json({
      status: 'pending',
      message: 'Pendaftaran berhasil dikirim. Akunmu menunggu verifikasi admin. Setelah diterima, kamu bisa masuk memakai username dan password yang baru dibuat.',
    }, 201);
  } catch (error) {
    console.error(error);
    return json({ error: 'Pendaftaran gagal. Coba lagi sebentar.' }, 500);
  }
};
