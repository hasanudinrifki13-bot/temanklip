import type { APIRoute } from 'astro';
import {
  checkRateLimit, ensureDb, hashPassword, isSameOrigin, json, readJson, sha256,
} from '../../../lib/db';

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
    const db = await ensureDb();
    const action = String(body.action ?? 'request');

    if (action === 'request') {
      const username = String(body.username ?? '').trim().toLowerCase();
      const email = String(body.email ?? '').trim().toLowerCase();
      const whatsapp = normalizeWhatsapp(String(body.whatsapp ?? ''));
      if (!(await checkRateLimit(db, request, 'reset-request', username || email, 5, 60 * 60))) {
        return json({ error: 'Terlalu banyak permintaan reset. Coba lagi nanti.' }, 429);
      }
      const result = await db.execute({
        sql: `SELECT id FROM users
              WHERE username = ? AND email = ? AND whatsapp = ?
                AND status IN ('active', 'limited') LIMIT 1`,
        args: [username, email, whatsapp],
      });
      if (result.rows.length) {
        const userId = String(result.rows[0].id);
        const now = new Date().toISOString();
        await db.batch([
          {
            sql: `UPDATE password_reset_requests SET status = 'cancelled', updated_at = ?
                  WHERE user_id = ? AND status IN ('pending', 'code_sent')`,
            args: [now, userId],
          },
          {
            sql: `INSERT INTO password_reset_requests(id, user_id, status, created_at, updated_at)
                  VALUES (?, ?, 'pending', ?, ?)`,
            args: [crypto.randomUUID(), userId, now, now],
          },
        ], 'write');
      }
      return json({
        message: 'Jika data cocok, permintaan reset diteruskan ke admin. Admin akan mengirim kode sekali pakai melalui WhatsApp yang terdaftar.',
      });
    }

    if (action === 'confirm') {
      const username = String(body.username ?? '').trim().toLowerCase();
      const code = String(body.code ?? '').trim().toUpperCase();
      const password = String(body.new_password ?? '');
      const confirm = String(body.confirm_password ?? '');
      if (!(await checkRateLimit(db, request, 'reset-confirm', username, 10, 15 * 60))) {
        return json({ error: 'Terlalu banyak percobaan kode reset. Coba lagi nanti.' }, 429);
      }
      if (password.length < 8 || password.length > 128) return json({ error: 'Password baru harus 8–128 karakter.' }, 400);
      if (password !== confirm) return json({ error: 'Konfirmasi password baru tidak sama.' }, 400);
      const result = await db.execute({
        sql: `SELECT r.id, r.user_id, r.code_hash, r.code_expires_at, r.attempts
              FROM password_reset_requests r JOIN users u ON u.id = r.user_id
              WHERE u.username = ? AND r.status = 'code_sent'
              ORDER BY r.created_at DESC LIMIT 1`,
        args: [username],
      });
      const row = result.rows[0];
      if (!row || String(row.code_expires_at ?? '') <= new Date().toISOString() || Number(row.attempts) >= 5) {
        return json({ error: 'Kode reset tidak valid atau sudah kedaluwarsa. Minta kode baru ke admin.' }, 400);
      }
      if (await sha256(code) !== String(row.code_hash ?? '')) {
        await db.execute({
          sql: 'UPDATE password_reset_requests SET attempts = attempts + 1, updated_at = ? WHERE id = ?',
          args: [new Date().toISOString(), String(row.id)],
        });
        return json({ error: 'Kode reset salah.' }, 400);
      }
      const now = new Date().toISOString();
      await db.batch([
        { sql: 'UPDATE users SET password_hash = ? WHERE id = ?', args: [await hashPassword(password), String(row.user_id)] },
        { sql: 'DELETE FROM sessions WHERE user_id = ?', args: [String(row.user_id)] },
        {
          sql: `UPDATE password_reset_requests SET status = 'used', code_hash = NULL, updated_at = ? WHERE id = ?`,
          args: [now, String(row.id)],
        },
      ], 'write');
      return json({ message: 'Password berhasil direset. Silakan masuk memakai password baru.' });
    }

    return json({ error: 'Aksi reset tidak dikenal.' }, 400);
  } catch (error) {
    console.error(error);
    return json({ error: 'Reset password gagal. Coba lagi sebentar.' }, 500);
  }
};
