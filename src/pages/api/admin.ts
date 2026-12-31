import type { APIRoute } from 'astro';
import { ensureDb, getEnv, getSettings, json, readJson } from '../../lib/db';

export const prerender = false;

async function adminToken(): Promise<string | null> {
  const password = getEnv('ADMIN_PASSWORD');
  const secret = getEnv('SESSION_SECRET') ?? 'temanklip-local-secret';
  if (!password) return null;
  const digest = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(`${password}:${secret}`));
  return Array.from(new Uint8Array(digest), (byte) => byte.toString(16).padStart(2, '0')).join('');
}

async function isAdmin(request: Request): Promise<boolean> {
  const expected = await adminToken();
  if (!expected) return false;
  const cookie = request.headers.get('cookie') ?? '';
  const value = cookie.split(';').map((part) => part.trim()).find((part) => part.startsWith('temanklip_admin='))?.split('=')[1];
  return value === expected;
}

export const POST: APIRoute = async ({ request }) => {
  const body = await readJson(request);
  const action = String(body.action ?? '');

  if (action === 'login') {
    const password = getEnv('ADMIN_PASSWORD');
    if (!password) return json({ error: 'ADMIN_PASSWORD belum diatur di environment.' }, 503);
    if (String(body.password ?? '') !== password) return json({ error: 'Password admin salah.' }, 401);
    const token = await adminToken();
    const secure = new URL(request.url).protocol === 'https:' ? '; Secure' : '';
    return new Response(JSON.stringify({ message: 'Berhasil masuk admin.' }), {
      headers: {
        'content-type': 'application/json; charset=utf-8',
        'set-cookie': `temanklip_admin=${token}; Path=/; HttpOnly; SameSite=Lax; Max-Age=${12 * 60 * 60}${secure}`,
      },
    });
  }

  if (!(await isAdmin(request))) return json({ error: 'Masuk admin dulu.' }, 401);
  const db = await ensureDb();

  if (action === 'logout') {
    return new Response(JSON.stringify({ message: 'Sudah keluar admin.' }), {
      headers: {
        'content-type': 'application/json; charset=utf-8',
        'set-cookie': 'temanklip_admin=; Path=/; HttpOnly; SameSite=Lax; Max-Age=0',
      },
    });
  }

  if (action === 'settings') {
    const allowed = [
      'feedback_points', 'helpful_bonus', 'post_cost', 'post_duration_hours',
      'daily_feedback_limit', 'daily_post_limit', 'max_active_posts',
      'pair_daily_limit', 'welcome_points', 'announcement',
    ];
    const now = new Date().toISOString();
    for (const key of allowed) {
      if (!(key in body)) continue;
      const value = key === 'announcement'
        ? String(body[key]).slice(0, 240)
        : String(Math.max(0, Math.min(10000, Number(body[key]) || 0)));
      await db.execute({
        sql: `INSERT INTO settings(key, value, updated_at) VALUES (?, ?, ?)
              ON CONFLICT(key) DO UPDATE SET value = excluded.value, updated_at = excluded.updated_at`,
        args: [key, value, now],
      });
    }
    return json({ message: 'Pengaturan disimpan.', settings: await getSettings(db) });
  }

  if (action === 'post_status') {
    const status = String(body.status ?? '');
    if (!['active', 'hidden', 'removed'].includes(status)) return json({ error: 'Status tidak valid.' }, 400);
    await db.execute({
      sql: 'UPDATE posts SET status = ? WHERE id = ? AND is_demo = 0',
      args: [status, String(body.post_id ?? '')],
    });
    return json({ message: 'Status postingan diperbarui.' });
  }

  if (action === 'report_status') {
    const status = String(body.status ?? '');
    if (!['open', 'resolved', 'rejected'].includes(status)) return json({ error: 'Status tidak valid.' }, 400);
    await db.execute({
      sql: 'UPDATE reports SET status = ? WHERE id = ?',
      args: [status, String(body.report_id ?? '')],
    });
    return json({ message: 'Status laporan diperbarui.' });
  }

  if (action === 'review_registration') {
    const decision = String(body.decision ?? '');
    const userId = String(body.user_id ?? '');
    const reviewNote = String(body.review_note ?? '').trim().slice(0, 500);
    if (!['approve', 'reject'].includes(decision) || !userId) {
      return json({ error: 'Keputusan verifikasi tidak valid.' }, 400);
    }
    const userResult = await db.execute({
      sql: `SELECT id, username, display_name, status FROM users
            WHERE id = ? AND username != 'temanklip' LIMIT 1`,
      args: [userId],
    });
    const user = userResult.rows[0];
    if (!user) return json({ error: 'Pendaftar tidak ditemukan.' }, 404);
    if (String(user.status) !== 'pending') {
      return json({ error: 'Pendaftaran ini sudah diverifikasi sebelumnya.' }, 409);
    }

    const now = new Date().toISOString();
    if (decision === 'approve') {
      const settings = await getSettings(db);
      await db.batch([
        {
          sql: `UPDATE users SET status = 'active', review_note = ?, reviewed_at = ?
                WHERE id = ? AND status = 'pending'`,
          args: [reviewNote || null, now, userId],
        },
        {
          sql: `INSERT OR IGNORE INTO point_ledger(
                  id, user_id, amount, kind, status, reference_id,
                  idempotency_key, note, created_at
                ) VALUES (?, ?, ?, 'welcome', 'available', ?, ?, 'Poin selamat datang setelah pendaftaran diterima admin', ?)`,
          args: [crypto.randomUUID(), userId, settings.welcome_points, userId, `welcome:${userId}`, now],
        },
      ], 'write');
      return json({ message: `Pendaftaran ${String(user.display_name)} diterima. Akun sudah bisa masuk.` });
    }

    await db.batch([
      {
        sql: `UPDATE users SET status = 'rejected', review_note = ?, reviewed_at = ?
              WHERE id = ? AND status = 'pending'`,
        args: [reviewNote || null, now, userId],
      },
      {
        sql: 'DELETE FROM sessions WHERE user_id = ?',
        args: [userId],
      },
    ], 'write');
    return json({ message: `Pendaftaran ${String(user.display_name)} ditolak.` });
  }

  if (action === 'user_status') {
    const status = String(body.status ?? '');
    if (!['active', 'limited', 'blocked'].includes(status)) return json({ error: 'Status tidak valid.' }, 400);
    await db.execute({
      sql: `UPDATE users SET status = ? WHERE id = ? AND username != 'temanklip'
            AND status NOT IN ('pending', 'rejected')`,
      args: [status, String(body.user_id ?? '')],
    });
    if (status === 'blocked') {
      await db.execute({ sql: 'DELETE FROM sessions WHERE user_id = ?', args: [String(body.user_id ?? '')] });
    }
    return json({ message: 'Status pengguna diperbarui.' });
  }

  return json({ error: 'Aksi admin tidak dikenal.' }, 400);
};

export const GET: APIRoute = async ({ request }) => {
  if (!(await isAdmin(request))) return json({ error: 'Masuk admin dulu.' }, 401);
  const db = await ensureDb();
  const [settings, stats, posts, reports, users] = await Promise.all([
    getSettings(db),
    db.execute(`SELECT
      (SELECT COUNT(*) FROM users WHERE username != 'temanklip' AND status IN ('active', 'limited')) AS users,
      (SELECT COUNT(*) FROM users WHERE status = 'pending') AS pending_users,
      (SELECT COUNT(*) FROM posts WHERE status = 'active' AND is_demo = 0) AS active_posts,
      (SELECT COUNT(*) FROM feedback) AS feedback,
      (SELECT COUNT(*) FROM reports WHERE status = 'open') AS open_reports`),
    db.execute(`SELECT p.id, p.platform, p.title, p.niche, p.status, p.is_demo, p.created_at, p.expires_at, p.url,
                       u.display_name, u.username, COUNT(f.id) AS feedback_count
                FROM posts p JOIN users u ON u.id = p.user_id
                LEFT JOIN feedback f ON f.post_id = p.id
                GROUP BY p.id ORDER BY p.created_at DESC LIMIT 80`),
    db.execute(`SELECT r.id, r.reason, r.status, r.created_at, p.title AS post_title,
                       u.display_name AS reporter_name
                FROM reports r JOIN posts p ON p.id = r.post_id
                JOIN users u ON u.id = r.reporter_id
                ORDER BY r.created_at DESC LIMIT 80`),
    db.execute(`SELECT u.id, u.username, u.display_name, u.niche, u.status, u.created_at,
                       u.email, u.whatsapp, u.social_platform, u.social_profile_url,
                       u.registration_note, u.review_note, u.reviewed_at,
                       COALESCE(SUM(l.amount), 0) AS balance
                FROM users u LEFT JOIN point_ledger l ON l.user_id = u.id AND l.status = 'available'
                WHERE u.username != 'temanklip'
                GROUP BY u.id
                ORDER BY CASE WHEN u.status = 'pending' THEN 0 ELSE 1 END, u.created_at DESC
                LIMIT 200`),
  ]);
  return json({ settings, stats: stats.rows[0], posts: posts.rows, reports: reports.rows, users: users.rows });
};
