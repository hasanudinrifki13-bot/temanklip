import type { APIRoute } from 'astro';
import { ensureDb, getCurrentUser, isSameOrigin, json, readJson } from '../../lib/db';

export const prerender = false;

export const GET: APIRoute = async ({ request, url }) => {
  const db = await ensureDb();
  const user = await getCurrentUser(db, request);
  if (!user) return json({ error: 'Masuk dulu.' }, 401);
  const page = Math.max(1, Number(url.searchParams.get('page')) || 1);
  const limit = 20;
  const [items, unread] = await Promise.all([
    db.execute({
      sql: `SELECT id, type, title, body, link, read_at, created_at
            FROM notifications WHERE user_id = ?
            ORDER BY created_at DESC LIMIT ? OFFSET ?`,
      args: [user.id, limit + 1, (page - 1) * limit],
    }),
    db.execute({
      sql: 'SELECT COUNT(*) AS total FROM notifications WHERE user_id = ? AND read_at IS NULL',
      args: [user.id],
    }),
  ]);
  return json({
    notifications: items.rows.slice(0, limit),
    unread: Number(unread.rows[0]?.total ?? 0),
    page,
    has_more: items.rows.length > limit,
  });
};

export const PATCH: APIRoute = async ({ request }) => {
  if (!isSameOrigin(request)) return json({ error: 'Permintaan tidak valid.' }, 403);
  const db = await ensureDb();
  const user = await getCurrentUser(db, request);
  if (!user) return json({ error: 'Masuk dulu.' }, 401);
  const body = await readJson(request);
  const now = new Date().toISOString();
  if (body.all) {
    await db.execute({
      sql: 'UPDATE notifications SET read_at = ? WHERE user_id = ? AND read_at IS NULL',
      args: [now, user.id],
    });
  } else {
    await db.execute({
      sql: 'UPDATE notifications SET read_at = ? WHERE id = ? AND user_id = ? AND read_at IS NULL',
      args: [now, String(body.id ?? ''), user.id],
    });
  }
  return json({ message: 'Notifikasi ditandai sudah dibaca.' });
};
