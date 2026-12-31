import type { APIRoute } from 'astro';
import { ensureDb, getCurrentUser, isSameOrigin, json, notifyUser, readJson } from '../../lib/db';

export const prerender = false;

export const POST: APIRoute = async ({ request }) => {
  try {
    if (!isSameOrigin(request)) return json({ error: 'Permintaan tidak valid.' }, 403);
    const db = await ensureDb();
    const user = await getCurrentUser(db, request);
    if (!user) return json({ error: 'Masuk dulu untuk melaporkan video.' }, 401);
    const body = await readJson(request);
    if (body.__too_large) return json({ error: 'Data terlalu besar.' }, 413);
    const postId = String(body.post_id ?? '');
    const reason = String(body.reason ?? '').trim().slice(0, 300);
    if (reason.length < 8) return json({ error: 'Jelaskan alasan laporan minimal 8 karakter.' }, 400);

    const post = await db.execute({ sql: 'SELECT user_id, is_demo, title FROM posts WHERE id = ?', args: [postId] });
    if (!post.rows.length) return json({ error: 'Video tidak ditemukan.' }, 404);
    if (String(post.rows[0].user_id) === user.id) return json({ error: 'Kamu tidak bisa melaporkan videomu sendiri.' }, 400);
    if (Number(post.rows[0].is_demo) === 1) return json({ message: 'Ini kartu contoh, laporan tidak diperlukan.' });

    const existingReport = await db.execute({
      sql: 'SELECT status FROM reports WHERE post_id = ? AND reporter_id = ?',
      args: [postId, user.id],
    });
    if (existingReport.rows.length && String(existingReport.rows[0].status) !== 'open') {
      return json({ error: 'Laporanmu untuk video ini sudah diperiksa admin dan tidak dapat dibuka lagi.' }, 409);
    }
    await db.execute({
      sql: `INSERT INTO reports(id, post_id, reporter_id, reason, status, created_at)
            VALUES (?, ?, ?, ?, 'open', ?)
            ON CONFLICT(post_id, reporter_id) DO UPDATE SET reason = excluded.reason
            WHERE reports.status = 'open'`,
      args: [crypto.randomUUID(), postId, user.id, reason, new Date().toISOString()],
    });

    const count = await db.execute({
      sql: `SELECT COUNT(*) AS total FROM reports WHERE post_id = ? AND status = 'open'`,
      args: [postId],
    });
    if (Number(count.rows[0]?.total ?? 0) >= 3) {
      const hidden = await db.execute({
        sql: `UPDATE posts SET status = 'hidden' WHERE id = ? AND status = 'active'`,
        args: [postId],
      });
      if (Number(hidden.rowsAffected ?? 0) > 0) {
        await notifyUser(db, String(post.rows[0].user_id), 'post_hidden', 'Video disembunyikan sementara',
          `“${String(post.rows[0].title)}” disembunyikan karena menerima beberapa laporan dan sedang diperiksa admin.`, '/app#videoku');
      }
    }
    return json({ message: 'Laporan diterima. Moderator akan memeriksanya.' }, 201);
  } catch (error) {
    console.error(error);
    return json({ error: 'Laporan gagal dikirim.' }, 500);
  }
};
