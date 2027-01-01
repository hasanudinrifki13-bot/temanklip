import type { APIRoute } from 'astro';
import { ensureDb, getBalance, getCurrentUser, getDisplaySessionOptions, getSettings, json, refreshScheduledPosts } from '../../lib/db';

export const prerender = false;

export const GET: APIRoute = async ({ request }) => {
  try {
    const db = await ensureDb();
    await refreshScheduledPosts(db);
    const settings = await getSettings(db);
    const user = await getCurrentUser(db, request);
    if (!user) return json({ user: null, balance: 0, settings, sessions: await getDisplaySessionOptions(db), my_posts: [], feedback_received: [], point_history: [], unread_notifications: 0, has_posted: false });

    const [balance, sessions, myPosts, feedbackReceived, pointHistory, unread, previousPosts] = await Promise.all([
      getBalance(db, user.id),
      getDisplaySessionOptions(db),
      db.execute({
        sql: `SELECT p.*, ds.name AS session_name, COUNT(f.id) AS feedback_count
              FROM posts p LEFT JOIN display_sessions ds ON ds.id = p.display_session_id
              LEFT JOIN feedback f ON f.post_id = p.id
              WHERE p.user_id = ?
              GROUP BY p.id ORDER BY p.created_at DESC LIMIT 20`,
        args: [user.id],
      }),
      db.execute({
        sql: `SELECT f.id, f.aspect, f.body, f.helpful, f.created_at,
                     p.title AS post_title, u.display_name AS from_name, u.username AS from_username
              FROM feedback f
              JOIN posts p ON p.id = f.post_id
              JOIN users u ON u.id = f.user_id
              WHERE p.user_id = ?
              ORDER BY f.created_at DESC LIMIT 30`,
        args: [user.id],
      }),
      db.execute({
        sql: `SELECT id, amount, kind, note, created_at FROM point_ledger
              WHERE user_id = ? AND status = 'available'
              ORDER BY created_at DESC LIMIT 30`,
        args: [user.id],
      }),
      db.execute({
        sql: 'SELECT COUNT(*) AS total FROM notifications WHERE user_id = ? AND read_at IS NULL',
        args: [user.id],
      }),
      db.execute({
        sql: 'SELECT COUNT(*) AS total FROM posts WHERE user_id = ? AND is_demo = 0',
        args: [user.id],
      }),
    ]);

    return json({
      user,
      balance,
      settings,
      sessions,
      my_posts: myPosts.rows,
      feedback_received: feedbackReceived.rows,
      point_history: pointHistory.rows,
      unread_notifications: Number(unread.rows[0]?.total ?? 0),
      has_posted: Number(previousPosts.rows[0]?.total ?? 0) > 0,
    });
  } catch (error) {
    console.error(error);
    return json({ error: 'Data pengguna gagal dimuat.' }, 500);
  }
};
