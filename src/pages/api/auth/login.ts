import type { APIRoute } from 'astro';
import { checkRateLimit, createSession, ensureDb, getBalance, isSameOrigin, json, readJson, sessionCookie, verifyPassword } from '../../../lib/db';
import { adminCookie, createAdminSession, getAdminUsername, hasAdminPassword, verifyAdminPassword } from '../../../lib/admin-auth';

export const prerender = false;

export const POST: APIRoute = async ({ request }) => {
  try {
    if (!isSameOrigin(request)) return json({ error: 'Permintaan tidak valid.' }, 403);
    const body = await readJson(request);
    if (body.__too_large) return json({ error: 'Data terlalu besar.' }, 413);
    const username = String(body.username ?? '').trim().toLowerCase();
    const password = String(body.password ?? '');
    if (!username || !password || password.length > 128) return json({ error: 'Username atau password salah.' }, 401);
    const db = await ensureDb();
    if (!(await checkRateLimit(db, request, 'login', username, 10, 15 * 60))) {
      return json({ error: 'Terlalu banyak percobaan masuk. Coba lagi 15 menit lagi.' }, 429);
    }

    // Satu form login untuk member dan admin. Username admin diarahkan ke panel admin.
    if (username && username === await getAdminUsername(db)) {
      if (!(await verifyAdminPassword(db, password))) {
        return json({ error: 'Username atau password salah.' }, 401);
      }
      if (!(await hasAdminPassword(db))) return json({ error: 'Password admin belum diatur di environment.' }, 503);
      const token = await createAdminSession(db);
      return new Response(JSON.stringify({
        role: 'admin',
        redirect: '/admin',
        message: 'Berhasil masuk sebagai admin.',
      }), {
        headers: { 'content-type': 'application/json; charset=utf-8', 'set-cookie': adminCookie(request, token) },
      });
    }

    const result = await db.execute({
      sql: `SELECT id, username, display_name, niche, role, status, review_note, password_hash
            FROM users WHERE username = ?`,
      args: [username],
    });
    const row = result.rows[0];
    const dummyHash = 'pbkdf2$100000$AAAAAAAAAAAAAAAAAAAAAA$AAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAA';
    const passwordOk = await verifyPassword(password, row ? String(row.password_hash) : dummyHash);
    if (!row || !passwordOk) {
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

    await db.batch([
      { sql: 'DELETE FROM sessions WHERE expires_at <= ?', args: [new Date().toISOString()] },
      { sql: 'UPDATE users SET last_login_at = ? WHERE id = ?', args: [new Date().toISOString(), String(row.id)] },
    ], 'write');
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
      redirect: '/app',
      message: 'Berhasil masuk. Selamat datang di TemanKlip.',
    }), {
      headers: { 'content-type': 'application/json; charset=utf-8', 'set-cookie': sessionCookie(token, request) },
    });
  } catch (error) {
    console.error(error);
    return json({ error: 'Login gagal. Coba lagi sebentar.' }, 500);
  }
};
