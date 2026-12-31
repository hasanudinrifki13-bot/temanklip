import type { APIRoute } from 'astro';
import { createSession, ensureDb, getBalance, json, readJson, sessionCookie, verifyPassword } from '../../../lib/db';

export const prerender = false;

export const POST: APIRoute = async ({ request }) => {
  try {
    const body = await readJson(request);
    const username = String(body.username ?? '').trim().toLowerCase();
    const password = String(body.password ?? '');
    const db = await ensureDb();
    const result = await db.execute({
      sql: `SELECT id, username, display_name, niche, role, status, review_note, password_hash
            FROM users WHERE username = ?`,
      args: [username],
    });
    const row = result.rows[0];
    if (!row || !(await verifyPassword(password, String(row.password_hash)))) {
      return json({ error: 'Username atau password salah.' }, 401);
    }
    if (row.status === 'pending') {
      return json({
        status: 'pending',
        error: 'Pendaftaranmu masih menunggu verifikasi admin. Coba masuk lagi setelah admin menerima akunmu.',
      }, 403);
    }
    if (row.status === 'rejected') {
      const note = row.review_note ? ` Alasan admin: ${String(row.review_note)}` : '';
      return json({
        status: 'rejected',
        error: `Pendaftaranmu belum diterima.${note} Kamu dapat mendaftar ulang dengan data yang diperbaiki.`,
      }, 403);
    }
    if (row.status === 'blocked') {
      return json({ error: 'Akun ini diblokir. Hubungi admin TemanKlip.' }, 403);
    }

    await db.execute({
      sql: 'UPDATE users SET last_login_at = ? WHERE id = ?',
      args: [new Date().toISOString(), String(row.id)],
    });
    const token = await createSession(db, String(row.id));
    return new Response(JSON.stringify({
      user: {
        id: row.id,
        username: row.username,
        display_name: row.display_name,
        niche: row.niche,
        role: row.role,
        status: row.status,
      },
      balance: await getBalance(db, String(row.id)),
      message: 'Berhasil masuk. Selamat datang di TemanKlip.',
    }), {
      headers: { 'content-type': 'application/json; charset=utf-8', 'set-cookie': sessionCookie(token, request) },
    });
  } catch (error) {
    console.error(error);
    return json({ error: 'Login gagal. Coba lagi sebentar.' }, 500);
  }
};
