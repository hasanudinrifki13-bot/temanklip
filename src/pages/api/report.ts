import type { APIRoute } from 'astro';
import { ensureDb, getCurrentUser, json, readJson } from '../../lib/db';

export const prerender = false;

export const POST: APIRoute = async ({ request }) => {
  try {
    const db = await ensureDb();
    const user = await getCurrentUser(db, request);
    if (!user) return json({ error: 'Masuk dulu untuk melaporkan video.' }, 401);
    const body = await readJson(request);
    const postId = String(body.post_id ?? '');
    const reason = String(body.reason ?? '').trim().slice(0, 300);
    if (reason.length < 8) return json({ error: 'Jelaskan alasan laporan minimal 8 karakter.' }, 400);

    const post = await db.execute({ sql: 'SELECT user_id, is_demo FROM posts WHERE id = ?', args: [postId] });
    if (!post.rows.length) return json({ error: 'Video tidak ditemukan.' }, 404);
    if (String(post.rows[0].user_id) === user.id) return json({ error: 'Kamu tidak bisa melaporkan videomu sendiri.' }, 400);
    if (Number(post.rows[0].is_demo) === 1) return json({ message: 'Ini kartu contoh, laporan tidak diperlukan.' });

    await db.execute({
      sql: `INSERT INTO reports(id, post_id, reporter_id, reason, status, created_at)
            VALUES (?, ?, ?, ?, 'open', ?)
            ON CONFLICT(post_id, reporter_id) DO UPDATE SET reason = excluded.reason, status = 'open'`,
      args: [crypto.randomUUID(), postId, user.id, reason, new Date().toISOString()],
    });

    const count = await db.execute({
      sql: `SELECT COUNT(*) AS total FROM reports WHERE post_id = ? AND status = 'open'`,
      args: [postId],
    });
    if (Number(count.rows[0]?.total ?? 0) >= 3) {
      await db.execute({
        sql: `UPDATE posts SET status = 'hidden' WHERE id = ? AND status = 'active'`,
        args: [postId],
      });
    }
    return json({ message: 'Laporan diterima. Moderator akan memeriksanya.' }, 201);
  } catch (error) {
    console.error(error);
    return json({ error: 'Laporan gagal dikirim.' }, 500);
  }
};
