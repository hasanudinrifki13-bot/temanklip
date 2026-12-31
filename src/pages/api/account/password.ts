import type { APIRoute } from 'astro';
import {
  clearSessionCookie, createSession, ensureDb, getCurrentUser, hashPassword,
  isSameOrigin, json, readJson, sessionCookie, verifyPassword,
} from '../../../lib/db';

export const prerender = false;

export const POST: APIRoute = async ({ request }) => {
  try {
    if (!isSameOrigin(request)) return json({ error: 'Permintaan tidak valid.' }, 403);
    const db = await ensureDb();
    const user = await getCurrentUser(db, request);
    if (!user) return json({ error: 'Masuk dulu.' }, 401);
    const body = await readJson(request);
    if (body.__too_large) return json({ error: 'Data terlalu besar.' }, 413);
    const current = String(body.current_password ?? '');
    const next = String(body.new_password ?? '');
    const confirm = String(body.confirm_password ?? '');
    const row = await db.execute({ sql: 'SELECT password_hash FROM users WHERE id = ?', args: [user.id] });
    if (!(await verifyPassword(current, String(row.rows[0]?.password_hash ?? '')))) {
      return json({ error: 'Password saat ini salah.' }, 401);
    }
    if (next.length < 8 || next.length > 128) return json({ error: 'Password baru harus 8–128 karakter.' }, 400);
    if (next !== confirm) return json({ error: 'Konfirmasi password baru tidak sama.' }, 400);
    if (next === current) return json({ error: 'Password baru harus berbeda dari password saat ini.' }, 400);
    await db.batch([
      { sql: 'UPDATE users SET password_hash = ? WHERE id = ?', args: [await hashPassword(next), user.id] },
      { sql: 'DELETE FROM sessions WHERE user_id = ?', args: [user.id] },
    ], 'write');
    const token = await createSession(db, user.id);
    return new Response(JSON.stringify({ message: 'Password berhasil diganti. Perangkat lain sudah dikeluarkan.' }), {
      headers: { 'content-type': 'application/json; charset=utf-8', 'set-cookie': sessionCookie(token, request) },
    });
  } catch (error) {
    console.error(error);
    return json({ error: 'Password gagal diganti.' }, 500);
  }
};
