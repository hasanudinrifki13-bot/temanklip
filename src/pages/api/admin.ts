import type { APIRoute } from 'astro';
import { ensureDb, getDisplaySessionOptions, getEnv, getSettings, hashPassword, json, readJson, refreshScheduledPosts, verifyPassword } from '../../lib/db';

export const prerender = false;

interface AdminProfile {
  display_name: string;
  role_label: string;
  email: string;
  whatsapp: string;
  bio: string;
  photo: string;
}

const ADMIN_PROFILE_DEFAULTS: AdminProfile = {
  display_name: 'Admin TemanKlip',
  role_label: 'Panel pengelola komunitas',
  email: '',
  whatsapp: '',
  bio: '',
  photo: '',
};

async function getAdminSettings(db: Awaited<ReturnType<typeof ensureDb>>) {
  const result = await db.execute({
    sql: `SELECT key, value FROM settings WHERE key LIKE 'admin_%'`,
    args: [],
  });
  const values: Record<string, string> = {};
  for (const row of result.rows) values[String(row.key)] = String(row.value ?? '');
  return values;
}

async function getAdminProfile(db: Awaited<ReturnType<typeof ensureDb>>): Promise<AdminProfile> {
  const values = await getAdminSettings(db);
  return {
    display_name: values.admin_display_name || ADMIN_PROFILE_DEFAULTS.display_name,
    role_label: values.admin_role_label || ADMIN_PROFILE_DEFAULTS.role_label,
    email: values.admin_email || '',
    whatsapp: values.admin_whatsapp || '',
    bio: values.admin_bio || '',
    photo: values.admin_photo || '',
  };
}

async function saveAdminSetting(db: Awaited<ReturnType<typeof ensureDb>>, key: string, value: string) {
  await db.execute({
    sql: `INSERT INTO settings(key, value, updated_at) VALUES (?, ?, ?)
          ON CONFLICT(key) DO UPDATE SET value = excluded.value, updated_at = excluded.updated_at`,
    args: [key, value, new Date().toISOString()],
  });
}

async function adminToken(db: Awaited<ReturnType<typeof ensureDb>>): Promise<string | null> {
  const values = await getAdminSettings(db);
  const passwordIdentity = values.admin_password_hash || getEnv('ADMIN_PASSWORD');
  const secret = getEnv('SESSION_SECRET') ?? 'temanklip-local-secret';
  if (!passwordIdentity) return null;
  const version = values.admin_password_version || '1';
  const digest = await crypto.subtle.digest(
    'SHA-256',
    new TextEncoder().encode(`${passwordIdentity}:${version}:${secret}`),
  );
  return Array.from(new Uint8Array(digest), (byte) => byte.toString(16).padStart(2, '0')).join('');
}

async function verifyAdminPassword(db: Awaited<ReturnType<typeof ensureDb>>, password: string): Promise<boolean> {
  const values = await getAdminSettings(db);
  if (values.admin_password_hash) return verifyPassword(password, values.admin_password_hash);
  const envPassword = getEnv('ADMIN_PASSWORD');
  return Boolean(envPassword && password === envPassword);
}

async function isAdmin(request: Request, db: Awaited<ReturnType<typeof ensureDb>>): Promise<boolean> {
  const expected = await adminToken(db);
  if (!expected) return false;
  const cookie = request.headers.get('cookie') ?? '';
  const value = cookie.split(';').map((part) => part.trim()).find((part) => part.startsWith('temanklip_admin='))?.split('=')[1];
  return value === expected;
}

function adminCookie(request: Request, token: string): string {
  const secure = new URL(request.url).protocol === 'https:' ? '; Secure' : '';
  return `temanklip_admin=${token}; Path=/; HttpOnly; SameSite=Lax; Max-Age=${12 * 60 * 60}${secure}`;
}

export const POST: APIRoute = async ({ request }) => {
  const body = await readJson(request);
  const action = String(body.action ?? '');

  const db = await ensureDb();

  if (action === 'login') {
    const values = await getAdminSettings(db);
    if (!values.admin_password_hash && !getEnv('ADMIN_PASSWORD')) {
      return json({ error: 'ADMIN_PASSWORD belum diatur di environment.' }, 503);
    }
    if (!(await verifyAdminPassword(db, String(body.password ?? '')))) {
      return json({ error: 'Password admin salah.' }, 401);
    }
    const token = await adminToken(db);
    return new Response(JSON.stringify({ message: 'Berhasil masuk admin.' }), {
      headers: {
        'content-type': 'application/json; charset=utf-8',
        'set-cookie': adminCookie(request, String(token)),
      },
    });
  }

  if (!(await isAdmin(request, db))) return json({ error: 'Masuk admin dulu.' }, 401);

  if (action === 'logout') {
    return new Response(JSON.stringify({ message: 'Sudah keluar admin.' }), {
      headers: {
        'content-type': 'application/json; charset=utf-8',
        'set-cookie': 'temanklip_admin=; Path=/; HttpOnly; SameSite=Lax; Max-Age=0',
      },
    });
  }

  if (action === 'profile_update') {
    const displayName = String(body.display_name ?? '').trim().slice(0, 60);
    const roleLabel = String(body.role_label ?? '').trim().slice(0, 80);
    const email = String(body.email ?? '').trim().toLowerCase().slice(0, 254);
    const whatsapp = String(body.whatsapp ?? '').replace(/[^\d+]/g, '').slice(0, 20);
    const bio = String(body.bio ?? '').trim().slice(0, 240);
    const photo = String(body.photo ?? '');
    if (displayName.length < 2) return json({ error: 'Nama admin minimal 2 karakter.' }, 400);
    if (!roleLabel) return json({ error: 'Jabatan/peran admin wajib diisi.' }, 400);
    if (email && !/^[^\s@]+@[^\s@]+\.[^\s@]{2,}$/.test(email)) {
      return json({ error: 'Format email admin tidak valid.' }, 400);
    }
    if (photo && !/^data:image\/(jpeg|png|webp);base64,[A-Za-z0-9+/=]+$/.test(photo)) {
      return json({ error: 'Foto profil harus JPG, PNG, atau WebP.' }, 400);
    }
    if (photo.length > 700_000) return json({ error: 'Foto profil terlalu besar. Pilih foto lain.' }, 400);

    await saveAdminSetting(db, 'admin_display_name', displayName);
    await saveAdminSetting(db, 'admin_role_label', roleLabel);
    await saveAdminSetting(db, 'admin_email', email);
    await saveAdminSetting(db, 'admin_whatsapp', whatsapp);
    await saveAdminSetting(db, 'admin_bio', bio);
    if (body.remove_photo) await saveAdminSetting(db, 'admin_photo', '');
    else if (photo) await saveAdminSetting(db, 'admin_photo', photo);
    return json({ message: 'Profil admin disimpan.', profile: await getAdminProfile(db) });
  }

  if (action === 'password_change') {
    const currentPassword = String(body.current_password ?? '');
    const newPassword = String(body.new_password ?? '');
    const confirmPassword = String(body.confirm_password ?? '');
    if (!(await verifyAdminPassword(db, currentPassword))) {
      return json({ error: 'Password saat ini salah.' }, 401);
    }
    if (newPassword.length < 8) return json({ error: 'Password baru minimal 8 karakter.' }, 400);
    if (newPassword !== confirmPassword) return json({ error: 'Konfirmasi password baru tidak sama.' }, 400);
    if (newPassword === currentPassword) return json({ error: 'Password baru harus berbeda dari password saat ini.' }, 400);

    const values = await getAdminSettings(db);
    const nextVersion = String((Number(values.admin_password_version) || 1) + 1);
    await saveAdminSetting(db, 'admin_password_hash', await hashPassword(newPassword));
    await saveAdminSetting(db, 'admin_password_version', nextVersion);
    const token = await adminToken(db);
    return new Response(JSON.stringify({ message: 'Password admin berhasil diganti. Gunakan password baru saat masuk lagi.' }), {
      headers: {
        'content-type': 'application/json; charset=utf-8',
        'set-cookie': adminCookie(request, String(token)),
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


  if (action === 'session_save') {
    const id = String(body.id ?? '').trim() || crypto.randomUUID();
    const name = String(body.name ?? '').trim().slice(0, 60);
    const startTime = String(body.start_time ?? '').trim();
    const endTime = String(body.end_time ?? '').trim();
    const quota = Math.floor(Number(body.quota));
    const isActive = body.is_active === false || body.is_active === 0 ? 0 : 1;
    const timePattern = /^([01]\d|2[0-3]):[0-5]\d$/;
    if (name.length < 2) return json({ error: 'Nama sesi minimal 2 karakter.' }, 400);
    if (!timePattern.test(startTime) || !timePattern.test(endTime)) {
      return json({ error: 'Jam sesi harus memakai format 24 jam, contoh 09:00.' }, 400);
    }
    if (endTime <= startTime) return json({ error: 'Jam selesai harus setelah jam mulai.' }, 400);
    if (!Number.isFinite(quota) || quota < 1 || quota > 10000) {
      return json({ error: 'Kuota sesi harus antara 1 sampai 10.000.' }, 400);
    }
    const now = new Date().toISOString();
    await db.execute({
      sql: `INSERT INTO display_sessions(id, name, start_time, end_time, quota, is_active, created_at, updated_at)
            VALUES (?, ?, ?, ?, ?, ?, ?, ?)
            ON CONFLICT(id) DO UPDATE SET
              name = excluded.name, start_time = excluded.start_time, end_time = excluded.end_time,
              quota = excluded.quota, is_active = excluded.is_active, updated_at = excluded.updated_at`,
      args: [id, name, startTime, endTime, quota, isActive, now, now],
    });
    return json({ message: `Sesi ${name} disimpan.`, sessions: await getDisplaySessionOptions(db, true) });
  }

  if (action === 'session_toggle') {
    const id = String(body.id ?? '').trim();
    if (!id) return json({ error: 'Sesi tidak ditemukan.' }, 400);
    await db.execute({
      sql: `UPDATE display_sessions
            SET is_active = CASE WHEN is_active = 1 THEN 0 ELSE 1 END, updated_at = ?
            WHERE id = ?`,
      args: [new Date().toISOString(), id],
    });
    return json({ message: 'Status sesi diperbarui.', sessions: await getDisplaySessionOptions(db, true) });
  }

  if (action === 'session_delete') {
    const id = String(body.id ?? '').trim();
    if (!id) return json({ error: 'Sesi tidak ditemukan.' }, 400);
    const booked = await db.execute({
      sql: `SELECT COUNT(*) AS total FROM posts
            WHERE display_session_id = ? AND status IN ('scheduled', 'active')`,
      args: [id],
    });
    if (Number(booked.rows[0]?.total ?? 0) > 0) {
      return json({ error: 'Sesi masih mempunyai postingan aktif/terjadwal. Nonaktifkan saja agar jadwal member tidak hilang.' }, 409);
    }
    await db.execute({ sql: 'DELETE FROM display_sessions WHERE id = ?', args: [id] });
    return json({ message: 'Sesi dihapus.', sessions: await getDisplaySessionOptions(db, true) });
  }

  if (action === 'post_status') {
    const status = String(body.status ?? '');
    if (!['active', 'hidden', 'removed'].includes(status)) return json({ error: 'Status tidak valid.' }, 400);
    const result = await db.execute({
      sql: `UPDATE posts SET status = ?
            WHERE id = ? AND is_demo = 0
              AND (? != 'active' OR scheduled_start_at IS NULL OR scheduled_start_at <= ?)`,
      args: [status, String(body.post_id ?? ''), status, new Date().toISOString()],
    });
    if (status === 'active' && Number(result.rowsAffected ?? 0) === 0) {
      return json({ error: 'Postingan terjadwal belum masuk jam sesinya.' }, 409);
    }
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
  const db = await ensureDb();
  if (!(await isAdmin(request, db))) return json({ error: 'Masuk admin dulu.' }, 401);
  await refreshScheduledPosts(db);
  const [settings, sessions, stats, posts, reports, users] = await Promise.all([
    getSettings(db),
    getDisplaySessionOptions(db, true),
    db.execute(`SELECT
      (SELECT COUNT(*) FROM users WHERE username != 'temanklip' AND status IN ('active', 'limited')) AS users,
      (SELECT COUNT(*) FROM users WHERE status = 'pending') AS pending_users,
      (SELECT COUNT(*) FROM posts WHERE status IN ('active', 'scheduled') AND is_demo = 0) AS active_posts,
      (SELECT COUNT(*) FROM feedback) AS feedback,
      (SELECT COUNT(*) FROM reports WHERE status = 'open') AS open_reports`),
    db.execute(`SELECT p.id, p.platform, p.title, p.niche, p.status, p.is_demo, p.created_at, p.expires_at, p.url,
                       p.display_session_id, p.session_date, p.scheduled_start_at, p.scheduled_end_at, ds.name AS session_name,
                       u.display_name, u.username, COUNT(f.id) AS feedback_count
                FROM posts p JOIN users u ON u.id = p.user_id
                LEFT JOIN display_sessions ds ON ds.id = p.display_session_id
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
  return json({ profile: await getAdminProfile(db), settings, sessions, stats: stats.rows[0], posts: posts.rows, reports: reports.rows, users: users.rows });
};
