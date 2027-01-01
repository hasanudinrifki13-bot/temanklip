import type { APIRoute } from 'astro';
import { auditAdmin, checkRateLimit, ensureDb, getBalance, getDisplaySessionOptions, getEnv, getSettings, hashPassword, isSameOrigin, json, nextDisplaySessionOccurrence, notifyUser, readJson, refreshScheduledPosts, sha256 } from '../../lib/db';
import { adminCookie, clearAdminCookie, createAdminSession, destroyAdminSession, getAdminSettings, getAdminUsername, hasAdminPassword, isAdmin, revokeAllAdminSessions, verifyAdminPassword } from '../../lib/admin-auth';

export const prerender = false;

interface AdminProfile {
  username: string;
  display_name: string;
  role_label: string;
  email: string;
  whatsapp: string;
  bio: string;
  photo: string;
}

const ADMIN_PROFILE_DEFAULTS: AdminProfile = {
  username: 'admin',
  display_name: 'Admin TemanKlip',
  role_label: 'Panel pengelola komunitas',
  email: '',
  whatsapp: '',
  bio: '',
  photo: '',
};

async function getAdminProfile(db: Awaited<ReturnType<typeof ensureDb>>): Promise<AdminProfile> {
  const values = await getAdminSettings(db);
  return {
    username: values.admin_username || getEnv('ADMIN_USERNAME') || ADMIN_PROFILE_DEFAULTS.username,
    display_name: values.admin_display_name || ADMIN_PROFILE_DEFAULTS.display_name,
    role_label: values.admin_role_label || ADMIN_PROFILE_DEFAULTS.role_label,
    email: values.admin_email || '',
    whatsapp: values.admin_whatsapp || '',
    bio: values.admin_bio || '',
    photo: values.admin_photo || '',
  };
}

function settingStatement(key: string, value: string) {
  return {
    sql: `INSERT INTO settings(key, value, updated_at) VALUES (?, ?, ?)
          ON CONFLICT(key) DO UPDATE SET value = excluded.value, updated_at = excluded.updated_at`,
    args: [key, value, new Date().toISOString()],
  };
}
async function saveAdminSetting(db: Awaited<ReturnType<typeof ensureDb>>, key: string, value: string) {
  await db.execute(settingStatement(key, value));
}

export const POST: APIRoute = async ({ request }) => {
  if (!isSameOrigin(request)) return json({ error: 'Permintaan tidak valid.' }, 403);
  const body = await readJson(request);
  if (body.__too_large) return json({ error: 'Data terlalu besar.' }, 413);
  const action = String(body.action ?? '');

  const db = await ensureDb();

  if (action === 'login') {
    if (!(await hasAdminPassword(db))) {
      return json({ error: 'ADMIN_PASSWORD belum diatur di environment.' }, 503);
    }
    const username = String(body.username ?? '').trim().toLowerCase();
    if (!(await checkRateLimit(db, request, 'admin-login', username, 10, 15 * 60))) {
      return json({ error: 'Terlalu banyak percobaan masuk admin. Coba lagi nanti.' }, 429);
    }
    const expectedUsername = await getAdminUsername(db);
    if (username !== expectedUsername || !(await verifyAdminPassword(db, String(body.password ?? '')))) {
      return json({ error: 'Username atau password admin salah.' }, 401);
    }
    const token = await createAdminSession(db);
    await auditAdmin(db, 'admin_login', username);
    return new Response(JSON.stringify({ message: 'Berhasil masuk admin.' }), {
      headers: {
        'content-type': 'application/json; charset=utf-8',
        'set-cookie': adminCookie(request, token),
      },
    });
  }

  if (!(await isAdmin(request, db))) return json({ error: 'Masuk admin dulu.' }, 401);

  if (action === 'logout') {
    await destroyAdminSession(db, request);
    await auditAdmin(db, 'admin_logout');
    return new Response(JSON.stringify({ message: 'Sudah keluar admin.' }), {
      headers: {
        'content-type': 'application/json; charset=utf-8',
        'set-cookie': clearAdminCookie(request),
      },
    });
  }

  if (action === 'profile_update') {
    const username = String(body.username ?? '').trim().toLowerCase();
    const displayName = String(body.display_name ?? '').trim().slice(0, 60);
    const roleLabel = String(body.role_label ?? '').trim().slice(0, 80);
    const email = String(body.email ?? '').trim().toLowerCase().slice(0, 254);
    const whatsapp = String(body.whatsapp ?? '').replace(/[^\d+]/g, '').slice(0, 20);
    const bio = String(body.bio ?? '').trim().slice(0, 240);
    const photo = String(body.photo ?? '');
    if (!/^[a-z0-9_]{3,24}$/.test(username)) return json({ error: 'Username admin harus 3–24 karakter: huruf kecil, angka, atau underscore.' }, 400);
    if (displayName.length < 2) return json({ error: 'Nama admin minimal 2 karakter.' }, 400);
    if (!roleLabel) return json({ error: 'Jabatan/peran admin wajib diisi.' }, 400);
    if (email && !/^[^\s@]+@[^\s@]+\.[^\s@]{2,}$/.test(email)) {
      return json({ error: 'Format email admin tidak valid.' }, 400);
    }
    if (photo && !/^data:image\/(jpeg|png|webp);base64,[A-Za-z0-9+/=]+$/.test(photo)) {
      return json({ error: 'Foto profil harus JPG, PNG, atau WebP.' }, 400);
    }
    if (photo.length > 700_000) return json({ error: 'Foto profil terlalu besar. Pilih foto lain.' }, 400);

    const statements = [
      settingStatement('admin_username', username),
      settingStatement('admin_display_name', displayName),
      settingStatement('admin_role_label', roleLabel),
      settingStatement('admin_email', email),
      settingStatement('admin_whatsapp', whatsapp),
      settingStatement('admin_bio', bio),
    ];
    if (body.remove_photo) statements.push(settingStatement('admin_photo', ''));
    else if (photo) statements.push(settingStatement('admin_photo', photo));
    await db.batch(statements, 'write');
    await revokeAllAdminSessions(db);
    const token = await createAdminSession(db);
    await auditAdmin(db, 'admin_profile_update', username);
    return new Response(JSON.stringify({ message: 'Profil admin disimpan.', profile: await getAdminProfile(db) }), {
      headers: {
        'content-type': 'application/json; charset=utf-8',
        'set-cookie': adminCookie(request, token),
      },
    });
  }

  if (action === 'password_change') {
    const currentPassword = String(body.current_password ?? '');
    const newPassword = String(body.new_password ?? '');
    const confirmPassword = String(body.confirm_password ?? '');
    if (!(await verifyAdminPassword(db, currentPassword))) {
      return json({ error: 'Password saat ini salah.' }, 401);
    }
    if (newPassword.length < 8 || newPassword.length > 128) return json({ error: 'Password baru harus 8–128 karakter.' }, 400);
    if (newPassword !== confirmPassword) return json({ error: 'Konfirmasi password baru tidak sama.' }, 400);
    if (newPassword === currentPassword) return json({ error: 'Password baru harus berbeda dari password saat ini.' }, 400);

    const values = await getAdminSettings(db);
    const nextVersion = String((Number(values.admin_password_version) || 1) + 1);
    await db.batch([
      settingStatement('admin_password_hash', await hashPassword(newPassword)),
      settingStatement('admin_password_version', nextVersion),
    ], 'write');
    await revokeAllAdminSessions(db);
    const token = await createAdminSession(db);
    await auditAdmin(db, 'admin_password_change');
    return new Response(JSON.stringify({ message: 'Password admin berhasil diganti. Gunakan password baru saat masuk lagi.' }), {
      headers: {
        'content-type': 'application/json; charset=utf-8',
        'set-cookie': adminCookie(request, token),
      },
    });
  }

  if (action === 'settings') {
    const allowed = [
      'feedback_points', 'helpful_bonus', 'first_post_cost', 'post_cost', 'post_duration_hours',
      'daily_feedback_limit', 'daily_post_limit', 'max_active_posts',
      'pair_daily_limit', 'welcome_points', 'show_demo_posts', 'announcement',
    ];
    const ranges: Record<string, [number, number]> = {
      feedback_points: [0, 1000], helpful_bonus: [0, 1000], first_post_cost: [0, 10000], post_cost: [0, 10000],
      post_duration_hours: [1, 720], daily_feedback_limit: [0, 1000],
      daily_post_limit: [1, 20], max_active_posts: [1, 100],
      pair_daily_limit: [0, 100], welcome_points: [0, 10000], show_demo_posts: [0, 1],
    };
    const statements = [];
    for (const key of allowed) {
      if (!(key in body)) continue;
      if (key === 'announcement') {
        statements.push(settingStatement(key, String(body[key]).trim().slice(0, 240)));
        continue;
      }
      const raw = key === 'show_demo_posts'
        ? (body[key] === true || body[key] === 1 || body[key] === '1' ? 1 : 0)
        : Number(body[key]);
      const [min, max] = ranges[key];
      if (!Number.isFinite(raw) || raw < min || raw > max) {
        return json({ error: `Nilai ${key} harus antara ${min} sampai ${max}.` }, 400);
      }
      statements.push(settingStatement(key, String(Math.floor(raw))));
    }
    if (statements.length) await db.batch(statements, 'write');
    await auditAdmin(db, 'settings_update', statements.map((item) => item.args[0]).join(','));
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
    if (isActive) {
      const overlap = await db.execute({
        sql: `SELECT name FROM display_sessions
              WHERE id != ? AND is_active = 1 AND start_time < ? AND end_time > ? LIMIT 1`,
        args: [id, endTime, startTime],
      });
      if (overlap.rows.length) {
        return json({ error: `Jam sesi bertabrakan dengan ${String(overlap.rows[0].name)}. Ubah jamnya atau nonaktifkan sesi tersebut.` }, 409);
      }
    }
    const bookedByDate = await db.execute({
      sql: `SELECT session_date, COUNT(*) AS total FROM posts
            WHERE display_session_id = ? AND status IN ('scheduled','active') AND is_demo = 0
            GROUP BY session_date ORDER BY total DESC LIMIT 1`,
      args: [id],
    });
    const maxBooked = Number(bookedByDate.rows[0]?.total ?? 0);
    if (quota < maxBooked) {
      return json({ error: `Kuota tidak bisa di bawah ${maxBooked} karena sudah ada postingan terbooking pada ${String(bookedByDate.rows[0].session_date)}.` }, 409);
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
    // Samakan jadwal postingan terbooking dengan jam sesi terbaru.
    const bookedPosts = await db.execute({
      sql: `SELECT id, user_id, title, session_date FROM posts
            WHERE display_session_id = ? AND status IN ('scheduled','active') AND is_demo = 0`,
      args: [id],
    });
    for (const post of bookedPosts.rows) {
      const [year, month, day] = String(post.session_date).split('-').map(Number);
      const starts = new Date(Date.UTC(year, month - 1, day, Number(startTime.slice(0,2)), Number(startTime.slice(3,5))) - 7 * 60 * 60 * 1000);
      const ends = new Date(Date.UTC(year, month - 1, day, Number(endTime.slice(0,2)), Number(endTime.slice(3,5))) - 7 * 60 * 60 * 1000);
      const status = ends <= new Date() ? 'expired' : starts <= new Date() ? 'active' : 'scheduled';
      await db.execute({
        sql: `UPDATE posts SET scheduled_start_at = ?, scheduled_end_at = ?, expires_at = ?, status = ? WHERE id = ?`,
        args: [starts.toISOString(), ends.toISOString(), ends.toISOString(), status, String(post.id)],
      });
      await notifyUser(db, String(post.user_id), 'session_updated', 'Jadwal sesi diperbarui',
        `“${String(post.title)}” sekarang dijadwalkan di ${name} ${String(post.session_date)} pukul ${startTime}–${endTime} WIB.`, '/app#videoku');
    }
    await auditAdmin(db, 'session_save', `${name} ${startTime}-${endTime} kuota ${quota} aktif ${isActive}`);
    return json({ message: `Sesi ${name} disimpan. ${bookedPosts.rows.length} jadwal terbooking disesuaikan.`, sessions: await getDisplaySessionOptions(db, true) });
  }

  if (action === 'session_toggle') {
    const id = String(body.id ?? '').trim();
    if (!id) return json({ error: 'Sesi tidak ditemukan.' }, 400);
    const toggled = await db.execute({
      sql: `UPDATE display_sessions
            SET is_active = CASE WHEN is_active = 1 THEN 0 ELSE 1 END, updated_at = ?
            WHERE id = ?`,
      args: [new Date().toISOString(), id],
    });
    if (!Number(toggled.rowsAffected ?? 0)) return json({ error: 'Sesi tidak ditemukan.' }, 404);
    await auditAdmin(db, 'session_toggle', id);
    return json({ message: 'Status sesi diperbarui. Jadwal yang sudah terbooking tetap berjalan.', sessions: await getDisplaySessionOptions(db, true) });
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
    const deleted = await db.execute({ sql: 'DELETE FROM display_sessions WHERE id = ?', args: [id] });
    if (!Number(deleted.rowsAffected ?? 0)) return json({ error: 'Sesi tidak ditemukan.' }, 404);
    await auditAdmin(db, 'session_delete', id);
    return json({ message: 'Sesi dihapus.', sessions: await getDisplaySessionOptions(db, true) });
  }

  if (action === 'post_status') {
    const status = String(body.status ?? '');
    const postId = String(body.post_id ?? '');
    if (!['active', 'hidden', 'removed'].includes(status)) return json({ error: 'Status tidak valid.' }, 400);
    const before = await db.execute({
      sql: 'SELECT id, user_id, title, status, expires_at, scheduled_start_at FROM posts WHERE id = ? AND is_demo = 0',
      args: [postId],
    });
    const post = before.rows[0];
    if (!post) return json({ error: 'Postingan tidak ditemukan.' }, 404);
    const nowIso = new Date().toISOString();
    if (status === 'active') {
      if (post.scheduled_start_at && String(post.scheduled_start_at) > nowIso) {
        return json({ error: 'Postingan terjadwal belum masuk jam sesinya.' }, 409);
      }
      if (String(post.expires_at) <= nowIso) {
        return json({ error: 'Masa tampil postingan sudah selesai dan tidak dapat diaktifkan lagi.' }, 409);
      }
    }
    const result = await db.execute({
      sql: 'UPDATE posts SET status = ? WHERE id = ? AND is_demo = 0',
      args: [status, postId],
    });
    if (!Number(result.rowsAffected ?? 0)) return json({ error: 'Status postingan gagal diperbarui.' }, 409);
    let refunded = 0;
    if (['hidden','removed'].includes(status) && ['active','scheduled'].includes(String(post.status))) {
      const cost = await db.execute({
        sql: `SELECT amount FROM point_ledger WHERE reference_id = ? AND kind = 'post_cost' LIMIT 1`,
        args: [postId],
      });
      const amount = Math.abs(Number(cost.rows[0]?.amount ?? 0));
      if (amount > 0) {
        const refund = await db.execute({
          sql: `INSERT OR IGNORE INTO point_ledger(id, user_id, amount, kind, status, reference_id, idempotency_key, note, created_at)
                VALUES (?, ?, ?, 'post_refund', 'available', ?, ?, 'Refund karena postingan disembunyikan/dihapus admin', ?)`,
          args: [crypto.randomUUID(), String(post.user_id), amount, postId, `post-refund:${postId}`, nowIso],
        });
        if (Number(refund.rowsAffected ?? 0) > 0) refunded = amount;
      }
    }
    await notifyUser(db, String(post.user_id), 'post_status', 'Status video diperbarui',
      `“${String(post.title)}” sekarang berstatus ${status === 'active' ? 'aktif' : status === 'hidden' ? 'disembunyikan' : 'dihapus'}.${refunded ? ` ${refunded} poin dikembalikan.` : ''}`,
      '/app#videoku');
    await auditAdmin(db, 'post_status', `${postId} ${String(post.status)} -> ${status} refund ${refunded}`);
    return json({ message: `Status postingan diperbarui.${refunded ? ` ${refunded} poin dikembalikan ke member.` : ''}` });
  }

  if (action === 'report_status') {
    const status = String(body.status ?? '');
    if (!['open', 'resolved', 'rejected'].includes(status)) return json({ error: 'Status tidak valid.' }, 400);
    const updated = await db.execute({
      sql: 'UPDATE reports SET status = ? WHERE id = ?',
      args: [status, String(body.report_id ?? '')],
    });
    if (!Number(updated.rowsAffected ?? 0)) return json({ error: 'Laporan tidak ditemukan.' }, 404);
    await auditAdmin(db, 'report_status', `${String(body.report_id ?? '')} -> ${status}`);
    return json({ message: 'Status laporan diperbarui. Postingan tidak otomatis diaktifkan; atur dari Kelola Postingan bila perlu.' });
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
                ) SELECT ?, ?, ?, 'welcome', 'available', ?, ?, 'Poin selamat datang setelah pendaftaran diterima admin', ?
                  WHERE EXISTS (SELECT 1 FROM users WHERE id = ? AND status = 'active' AND reviewed_at = ?)`,
          args: [crypto.randomUUID(), userId, settings.welcome_points, userId, `welcome:${userId}`, now, userId, now],
        },
      ], 'write');
      const check = await db.execute({ sql: 'SELECT status FROM users WHERE id = ?', args: [userId] });
      if (String(check.rows[0]?.status) !== 'active') return json({ error: 'Pendaftaran ini sudah diverifikasi sebelumnya.' }, 409);
      await notifyUser(db, userId, 'registration_approved', 'Pendaftaran diterima',
        `Selamat datang di TemanKlip. Kamu mendapat ${settings.welcome_points} poin selamat datang. Lengkapi profil untuk mulai share link.`, '/app#profil');
      await auditAdmin(db, 'registration_approve', `${String(user.username)} ${reviewNote}`);
      return json({ message: `Pendaftaran ${String(user.display_name)} diterima. Akun sudah bisa masuk.` });
    }

    await db.batch([
      {
        sql: `UPDATE users SET status = 'rejected', review_note = ?, reviewed_at = ?
              WHERE id = ? AND status = 'pending'`,
        args: [reviewNote || null, now, userId],
      },
      {
        sql: `DELETE FROM sessions WHERE user_id = ?
              AND EXISTS (SELECT 1 FROM users WHERE id = ? AND status = 'rejected' AND reviewed_at = ?)`,
        args: [userId, userId, now],
      },
    ], 'write');
    const check = await db.execute({ sql: 'SELECT status FROM users WHERE id = ?', args: [userId] });
    if (String(check.rows[0]?.status) !== 'rejected') return json({ error: 'Pendaftaran ini sudah diverifikasi sebelumnya.' }, 409);
    await auditAdmin(db, 'registration_reject', `${String(user.username)} ${reviewNote}`);
    return json({ message: `Pendaftaran ${String(user.display_name)} ditolak.` });
  }


  if (action === 'review_registrations_bulk') {
    const decision = String(body.decision ?? '');
    const reviewNote = String(body.review_note ?? '').trim().slice(0, 500);
    const requestedIds = Array.isArray(body.user_ids)
      ? [...new Set(body.user_ids.map((id) => String(id)).filter(Boolean))].slice(0, 100)
      : [];
    if (!['approve', 'reject'].includes(decision) || !requestedIds.length) {
      return json({ error: 'Pilih minimal satu pendaftar untuk diverifikasi.' }, 400);
    }
    const placeholders = requestedIds.map(() => '?').join(',');
    const pending = await db.execute({
      sql: `SELECT id, username, display_name FROM users
            WHERE status = 'pending' AND username != 'temanklip' AND id IN (${placeholders})`,
      args: requestedIds,
    });
    if (!pending.rows.length) return json({ error: 'Tidak ada pendaftar menunggu yang dapat diverifikasi.' }, 404);
    const settings = decision === 'approve' ? await getSettings(db) : null;
    let processed = 0;
    for (const user of pending.rows) {
      const userId = String(user.id);
      const now = new Date().toISOString();
      if (decision === 'approve') {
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
                  ) SELECT ?, ?, ?, 'welcome', 'available', ?, ?, 'Poin selamat datang setelah pendaftaran diterima admin', ?
                    WHERE EXISTS (SELECT 1 FROM users WHERE id = ? AND status = 'active' AND reviewed_at = ?)`,
            args: [crypto.randomUUID(), userId, settings!.welcome_points, userId, `welcome:${userId}`, now, userId, now],
          },
        ], 'write');
        const check = await db.execute({ sql: 'SELECT status FROM users WHERE id = ?', args: [userId] });
        if (String(check.rows[0]?.status) !== 'active') continue;
        await notifyUser(db, userId, 'registration_approved', 'Pendaftaran diterima',
          `Selamat datang di TemanKlip. Kamu mendapat ${settings!.welcome_points} poin selamat datang. Lengkapi profil untuk mulai share link.`, '/app#profil');
      } else {
        await db.batch([
          {
            sql: `UPDATE users SET status = 'rejected', review_note = ?, reviewed_at = ?
                  WHERE id = ? AND status = 'pending'`,
            args: [reviewNote || null, now, userId],
          },
          {
            sql: `DELETE FROM sessions WHERE user_id = ?
                  AND EXISTS (SELECT 1 FROM users WHERE id = ? AND status = 'rejected' AND reviewed_at = ?)`,
            args: [userId, userId, now],
          },
        ], 'write');
        const check = await db.execute({ sql: 'SELECT status FROM users WHERE id = ?', args: [userId] });
        if (String(check.rows[0]?.status) !== 'rejected') continue;
      }
      processed += 1;
    }
    await auditAdmin(db, decision === 'approve' ? 'registration_approve_bulk' : 'registration_reject_bulk',
      `${processed} pendaftar ${reviewNote}`.trim());
    return json({
      message: decision === 'approve'
        ? `${processed} pendaftaran berhasil diterima. Akun mereka sudah bisa masuk.`
        : `${processed} pendaftaran berhasil ditolak.`,
      processed,
    });
  }

  if (action === 'user_status') {
    const status = String(body.status ?? '');
    if (!['active', 'limited', 'blocked'].includes(status)) return json({ error: 'Status tidak valid.' }, 400);
    const updated = await db.execute({
      sql: `UPDATE users SET status = ? WHERE id = ? AND username != 'temanklip'
            AND status NOT IN ('pending', 'rejected')`,
      args: [status, String(body.user_id ?? '')],
    });
    if (!Number(updated.rowsAffected ?? 0)) return json({ error: 'Pengguna tidak ditemukan atau statusnya tidak dapat diubah dari sini.' }, 404);
    if (status === 'blocked') {
      await db.execute({ sql: 'DELETE FROM sessions WHERE user_id = ?', args: [String(body.user_id ?? '')] });
    } else {
      await notifyUser(db, String(body.user_id ?? ''), 'account_status', 'Status akun diperbarui',
        status === 'limited' ? 'Akunmu sedang dibatasi sementara. Kamu masih bisa masuk, tetapi belum bisa share link.' : 'Akunmu sudah aktif kembali.', '/app#profil');
    }
    await auditAdmin(db, 'user_status', `${String(body.user_id ?? '')} -> ${status}`);
    return json({ message: 'Status pengguna diperbarui.' });
  }

  if (action === 'user_delete') {
    const userId = String(body.user_id ?? '');
    const target = await db.execute({
      sql: `SELECT id, username, display_name, email, status FROM users
            WHERE id = ? AND username != 'temanklip'`,
      args: [userId],
    });
    const user = target.rows[0];
    if (!user) return json({ error: 'Pengguna tidak ditemukan.' }, 404);
    if (String(user.status) !== 'blocked') {
      return json({ error: 'Akun hanya bisa dihapus permanen setelah statusnya Diblokir.' }, 409);
    }
    await db.batch([
      { sql: 'DELETE FROM feedback WHERE user_id = ? OR post_id IN (SELECT id FROM posts WHERE user_id = ?)', args: [userId, userId] },
      { sql: 'DELETE FROM reports WHERE reporter_id = ? OR post_id IN (SELECT id FROM posts WHERE user_id = ?)', args: [userId, userId] },
      { sql: 'DELETE FROM point_ledger WHERE user_id = ?', args: [userId] },
      { sql: 'DELETE FROM notifications WHERE user_id = ?', args: [userId] },
      { sql: 'DELETE FROM password_reset_requests WHERE user_id = ?', args: [userId] },
      { sql: 'DELETE FROM sessions WHERE user_id = ?', args: [userId] },
      { sql: 'DELETE FROM risk_events WHERE user_id = ?', args: [userId] },
      { sql: 'DELETE FROM posts WHERE user_id = ?', args: [userId] },
      { sql: 'DELETE FROM auth_otps WHERE email = ?', args: [String(user.email ?? '')] },
      { sql: "DELETE FROM users WHERE id = ? AND status = 'blocked'", args: [userId] },
    ], 'write');
    await auditAdmin(db, 'user_delete', `${String(user.username)} (${String(user.display_name)}) dihapus permanen setelah diblokir`);
    return json({ message: `Akun @${String(user.username)} sudah dihapus permanen. Username, email, dan WhatsApp-nya sekarang bisa dipakai daftar baru.` });
  }

  if (action === 'point_adjust') {
    const userId = String(body.user_id ?? '');
    const amount = Math.floor(Number(body.amount));
    const note = String(body.note ?? '').trim().slice(0, 240);
    if (!Number.isFinite(amount) || amount === 0 || Math.abs(amount) > 100000) {
      return json({ error: 'Jumlah penyesuaian poin harus bukan 0 dan maksimal 100.000.' }, 400);
    }
    if (note.length < 4) return json({ error: 'Alasan penyesuaian poin wajib diisi.' }, 400);
    const target = await db.execute({
      sql: "SELECT id, username, display_name FROM users WHERE id = ? AND username != 'temanklip' AND status IN ('active','limited')",
      args: [userId],
    });
    if (!target.rows.length) return json({ error: 'Member aktif tidak ditemukan.' }, 404);
    const balance = await getBalance(db, userId);
    if (balance + amount < 0) return json({ error: `Saldo hanya ${balance} poin, pengurangan terlalu besar.` }, 400);
    await db.execute({
      sql: `INSERT INTO point_ledger(id, user_id, amount, kind, status, reference_id, idempotency_key, note, created_at)
            VALUES (?, ?, ?, 'admin_adjustment', 'available', ?, ?, ?, ?)`,
      args: [crypto.randomUUID(), userId, amount, userId, `admin-adjust:${crypto.randomUUID()}`, note, new Date().toISOString()],
    });
    await notifyUser(db, userId, 'point_adjustment', 'Poin disesuaikan admin',
      `${amount > 0 ? '+' : ''}${amount} poin. Alasan: ${note}`, '/app#profil');
    await auditAdmin(db, 'point_adjust', `${String(target.rows[0].username)} ${amount} ${note}`);
    return json({ message: `Poin ${String(target.rows[0].display_name)} disesuaikan ${amount > 0 ? '+' : ''}${amount}.`, balance: balance + amount });
  }

  if (action === 'reset_code') {
    const requestId = String(body.request_id ?? '');
    const result = await db.execute({
      sql: `SELECT r.id, r.user_id, u.username, u.display_name, u.whatsapp
            FROM password_reset_requests r JOIN users u ON u.id = r.user_id
            WHERE r.id = ? AND r.status IN ('pending','code_sent')`,
      args: [requestId],
    });
    const row = result.rows[0];
    if (!row) return json({ error: 'Permintaan reset tidak ditemukan atau sudah selesai.' }, 404);
    const alphabet = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789';
    const bytes = crypto.getRandomValues(new Uint8Array(8));
    const code = Array.from(bytes, (byte) => alphabet[byte % alphabet.length]).join('');
    const expires = new Date(Date.now() + 30 * 60 * 1000).toISOString();
    await db.execute({
      sql: `UPDATE password_reset_requests
            SET status = 'code_sent', code_hash = ?, code_expires_at = ?, attempts = 0, updated_at = ?
            WHERE id = ?`,
      args: [await sha256(code), expires, new Date().toISOString(), requestId],
    });
    await auditAdmin(db, 'password_reset_code', String(row.username));
    return json({
      message: `Kode reset untuk ${String(row.display_name)} dibuat. Kirim melalui WhatsApp terdaftar; kode berlaku 30 menit.`,
      code,
      whatsapp: row.whatsapp,
      username: row.username,
      expires_at: expires,
    });
  }

  return json({ error: 'Aksi admin tidak dikenal.' }, 400);
};

export const GET: APIRoute = async ({ request, url }) => {
  const db = await ensureDb();
  if (!(await isAdmin(request, db))) return json({ error: 'Masuk admin dulu.' }, 401);
  await refreshScheduledPosts(db);
  const page = Math.max(1, Number(url.searchParams.get('page')) || 1);
  const limit = 30;
  const offset = (page - 1) * limit;
  const q = (url.searchParams.get('q') ?? '').trim().slice(0, 80);
  const like = `%${q}%`;
  const userStatus = url.searchParams.get('user_status') ?? 'all';
  const postStatus = url.searchParams.get('post_status') ?? 'all';
  const reportStatus = url.searchParams.get('report_status') ?? 'all';
  const [settings, sessions, stats, posts, reports, users, pendingUsers, resetRequests, auditLogs] = await Promise.all([
    getSettings(db),
    getDisplaySessionOptions(db, true),
    db.execute(`SELECT
      (SELECT COUNT(*) FROM users WHERE username != 'temanklip' AND status IN ('active', 'limited')) AS users,
      (SELECT COUNT(*) FROM users WHERE status = 'pending') AS pending_users,
      (SELECT COUNT(*) FROM posts WHERE status IN ('active', 'scheduled') AND is_demo = 0) AS active_posts,
      (SELECT COUNT(*) FROM feedback WHERE post_id NOT LIKE 'demo-%') AS feedback,
      (SELECT COUNT(*) FROM reports WHERE status = 'open') AS open_reports,
      (SELECT COUNT(*) FROM password_reset_requests WHERE status IN ('pending','code_sent')) AS reset_requests`),
    db.execute({
      sql: `SELECT p.id, p.platform, p.title, p.niche, p.status, p.is_demo, p.created_at, p.expires_at, p.url,
                       p.display_session_id, p.session_date, p.scheduled_start_at, p.scheduled_end_at, ds.name AS session_name,
                       u.display_name, u.username, COUNT(f.id) AS feedback_count
                FROM posts p JOIN users u ON u.id = p.user_id
                LEFT JOIN display_sessions ds ON ds.id = p.display_session_id
                LEFT JOIN feedback f ON f.post_id = p.id
                WHERE (? = '' OR p.title LIKE ? OR u.username LIKE ? OR u.display_name LIKE ?)
                  AND (? = 'all' OR p.status = ?)
                GROUP BY p.id ORDER BY p.created_at DESC LIMIT ? OFFSET ?`,
      args: [q, like, like, like, postStatus, postStatus, limit + 1, offset],
    }),
    db.execute({
      sql: `SELECT r.id, r.reason, r.status, r.created_at, p.title AS post_title,
                       u.display_name AS reporter_name
                FROM reports r JOIN posts p ON p.id = r.post_id
                JOIN users u ON u.id = r.reporter_id
                WHERE (? = '' OR r.reason LIKE ? OR p.title LIKE ? OR u.display_name LIKE ?)
                  AND (? = 'all' OR r.status = ?)
                ORDER BY r.created_at DESC LIMIT ? OFFSET ?`,
      args: [q, like, like, like, reportStatus, reportStatus, limit + 1, offset],
    }),
    db.execute({
      sql: `SELECT u.id, u.username, u.display_name, u.niche, u.status, u.created_at,
                       u.email, u.whatsapp, u.social_platform, u.social_profile_url,
                       u.registration_note, u.review_note, u.reviewed_at,
                       COALESCE(SUM(l.amount), 0) AS balance
                FROM users u LEFT JOIN point_ledger l ON l.user_id = u.id AND l.status = 'available'
                WHERE u.username != 'temanklip'
                  AND (? = '' OR u.username LIKE ? OR u.display_name LIKE ? OR u.email LIKE ? OR u.whatsapp LIKE ?)
                  AND (? = 'all' OR u.status = ?)
                GROUP BY u.id
                ORDER BY CASE WHEN u.status = 'pending' THEN 0 ELSE 1 END, u.created_at DESC
                LIMIT ? OFFSET ?`,
      args: [q, like, like, like, like, userStatus, userStatus, limit + 1, offset],
    }),
    db.execute(`SELECT id, username, display_name, email, whatsapp, registration_note, created_at
                FROM users
                WHERE status = 'pending' AND username != 'temanklip'
                ORDER BY created_at ASC LIMIT 100`),
    db.execute(`SELECT r.id, r.status, r.created_at, r.code_expires_at,
                       u.username, u.display_name, u.whatsapp
                FROM password_reset_requests r JOIN users u ON u.id = r.user_id
                WHERE r.status IN ('pending','code_sent')
                ORDER BY r.created_at DESC LIMIT 30`),
    db.execute(`SELECT id, action, detail, created_at FROM admin_audit_logs
                ORDER BY created_at DESC LIMIT 50`),
  ]);
  return json({
    profile: await getAdminProfile(db),
    settings,
    sessions,
    stats: stats.rows[0],
    posts: posts.rows.slice(0, limit),
    reports: reports.rows.slice(0, limit),
    users: users.rows.slice(0, limit),
    pending_users: pendingUsers.rows,
    reset_requests: resetRequests.rows,
    audit_logs: auditLogs.rows,
    pagination: {
      page,
      limit,
      posts_has_more: posts.rows.length > limit,
      reports_has_more: reports.rows.length > limit,
      users_has_more: users.rows.length > limit,
    },
  });
};
