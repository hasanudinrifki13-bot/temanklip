import type { APIRoute } from 'astro';
import {
  checkRateLimit, ensureDb, hashPassword, isSameOrigin, json,
  normalizeSocialProfileUrl, readJson, SOCIAL_NICHES, SOCIAL_PLATFORMS,
} from '../../../lib/db';
import { getAdminUsername } from '../../../lib/admin-auth';

export const prerender = false;

function normalizeWhatsapp(value: string): string {
  let digits = value.replace(/\D/g, '');
  if (digits.startsWith('0')) digits = `62${digits.slice(1)}`;
  return digits;
}

export const POST: APIRoute = async ({ request }) => {
  try {
    if (!isSameOrigin(request)) return json({ error: 'Permintaan tidak valid.' }, 403);
    const body = await readJson(request);
    if (body.__too_large) return json({ error: 'Data terlalu besar.' }, 413);
    if (String(body.website ?? '').trim()) {
      return json({ message: 'Pendaftaran diterima dan menunggu verifikasi admin.' }, 201);
    }

    const username = String(body.username ?? '').trim().toLowerCase();
    const displayName = String(body.display_name ?? '').trim();
    const email = String(body.email ?? '').trim().toLowerCase();
    const whatsapp = normalizeWhatsapp(String(body.whatsapp ?? ''));
    const socialPlatform = String(body.social_platform ?? '').trim();
    const niche = String(body.niche ?? 'Umum').trim();
    const socialProfileUrl = normalizeSocialProfileUrl(
      socialPlatform,
      String(body.social_profile_url ?? ''),
    );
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
    if (!(SOCIAL_PLATFORMS as readonly string[]).includes(socialPlatform)) {
      return json({ error: 'Pilih platform yang ingin kamu gunakan.' }, 400);
    }
    if (!(SOCIAL_NICHES as readonly string[]).includes(niche)) {
      return json({ error: 'Pilih niche utama yang valid.' }, 400);
    }
    if (!socialProfileUrl) {
      return json({ error: 'Masukkan link atau nama profil yang sesuai dengan platform pilihanmu.' }, 400);
    }
    if (password.length < 8 || password.length > 128) {
      return json({ error: 'Password harus 8–128 karakter.' }, 400);
    }

    const db = await ensureDb();
    const reserved = new Set(['admin', 'administrator', 'temanklip', 'moderator', 'support', 'official', await getAdminUsername(db)]);
    if (reserved.has(username)) {
      return json({ error: 'Username tersebut tidak dapat dipakai. Pilih username lain.' }, 400);
    }
    const existingResult = await db.execute({
      sql: `SELECT id, username, email, whatsapp, status FROM users
            WHERE username = ? OR email = ? OR whatsapp = ?`,
      args: [username, email, whatsapp],
    });
    const matches = existingResult.rows;
    const existing = matches.length === 1 ? matches[0] : undefined;
    const now = new Date().toISOString();
    const passwordHash = await hashPassword(password);

    if (matches.length > 1) {
      return json({ error: 'Username, email, atau WhatsApp sudah terdaftar.' }, 409);
    }
    if (existing && String(existing.status) === 'rejected'
      && !(String(existing.username).toLowerCase() === username
        && String(existing.email).toLowerCase() === email
        && String(existing.whatsapp) === whatsapp)) {
      return json({ error: 'Data pendaftaran ulang harus sama persis dengan data yang ditolak. Hubungi admin bila ada data yang perlu diubah.' }, 409);
    }
    if (existing && String(existing.status) !== 'rejected') {
      if (String(existing.status) === 'pending') {
        return json({ error: 'Pendaftaran dengan username/email/WhatsApp ini sudah menunggu verifikasi admin.' }, 409);
      }
      return json({ error: 'Username, email, atau WhatsApp sudah terdaftar.' }, 409);
    }

    // Hitung rate limit hanya setelah data valid, tidak duplikat, dan password
    // berhasil di-hash. Percobaan yang gagal karena error server tidak boleh
    // mengunci pengguna. Namespace v2 juga membersihkan hitungan lama yang
    // terlanjur tercatat selama bug PBKDF2 production.
    if (!(await checkRateLimit(db, request, 'register-v2', email, 10, 60 * 60))) {
      return json({ error: 'Terlalu banyak pendaftaran dari koneksi ini. Coba lagi nanti.' }, 429);
    }

    if (existing) {
      await db.execute({
        sql: `UPDATE users SET
                username = ?, display_name = ?, niche = ?, password_hash = ?,
                status = 'pending', email = ?, email_verified_at = NULL,
                auth_provider = 'manual', whatsapp = ?, social_platform = ?,
                social_profile_url = ?, profile_completed_at = ?,
                registration_note = ?, review_note = NULL,
                reviewed_at = NULL, created_at = ?, last_login_at = NULL
              WHERE id = ?`,
        args: [
          username, displayName, niche, passwordHash, email, whatsapp,
          socialPlatform, socialProfileUrl, now,
          registrationNote || null, now,
          String(existing.id),
        ],
      });
      await db.execute({ sql: 'DELETE FROM sessions WHERE user_id = ?', args: [String(existing.id)] });
    } else {
      await db.execute({
        sql: `INSERT INTO users(
                id, username, display_name, niche, password_hash, role, status,
                email, auth_provider, whatsapp, social_platform, social_profile_url,
                profile_completed_at, registration_note, created_at
              ) VALUES (?, ?, ?, ?, ?, 'user', 'pending', ?, 'manual', ?, ?, ?, ?, ?, ?)`,
        args: [
          crypto.randomUUID(), username, displayName, niche, passwordHash,
          email, whatsapp, socialPlatform, socialProfileUrl, now,
          registrationNote || null, now,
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
