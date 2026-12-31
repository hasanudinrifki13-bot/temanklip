import type { APIRoute } from 'astro';
import {
  embedUrlFor,
  ensureDb,
  getBalance,
  getCurrentUser,
  getDisplaySessionOptions,
  getSettings,
  refreshScheduledPosts,
  json,
  parseVideoUrl,
  readJson,
  startOfTodayIso,
  type Post,
} from '../../lib/db';

export const prerender = false;

export const GET: APIRoute = async ({ request, url }) => {
  try {
    const db = await ensureDb();
    await refreshScheduledPosts(db);
    const user = await getCurrentUser(db, request);
    const platform = url.searchParams.get('platform') ?? 'all';
    const niche = url.searchParams.get('niche') ?? 'all';
    const args: string[] = [new Date().toISOString(), user?.id ?? ''];
    let filter = '';
    if (['tiktok', 'youtube', 'facebook', 'shopee'].includes(platform)) {
      filter += ' AND p.platform = ?';
      args.push(platform);
    }
    if (niche !== 'all') {
      filter += ' AND p.niche = ?';
      args.push(niche);
    }

    const result = await db.execute({
      sql: `SELECT p.id, p.user_id, p.platform, p.url, p.normalized_url, p.video_id,
                   p.title, p.niche, p.status, p.is_demo, p.created_at, p.expires_at,
                   p.display_session_id, p.session_date, p.scheduled_start_at, p.scheduled_end_at, ds.name AS session_name,
                   u.username, u.display_name,
                   COUNT(DISTINCT f.id) AS feedback_count,
                   MAX(CASE WHEN f.user_id = ? THEN 1 ELSE 0 END) AS already_feedback
            FROM posts p
            JOIN users u ON u.id = p.user_id
            LEFT JOIN display_sessions ds ON ds.id = p.display_session_id
            LEFT JOIN feedback f ON f.post_id = p.id
            WHERE p.status = 'active' AND p.expires_at > ? AND (p.scheduled_start_at IS NULL OR p.scheduled_start_at <= ?) ${filter}
            GROUP BY p.id
            ORDER BY p.is_demo ASC, feedback_count ASC, p.created_at DESC
            LIMIT 60`,
      args: [args[1], args[0], args[0], ...args.slice(2)],
    });

    const posts = result.rows.map((row) => {
      const post = row as unknown as Post & { already_feedback: number };
      return { ...post, embed_url: embedUrlFor(post), is_mine: user?.id === post.user_id };
    });
    return json({ posts });
  } catch (error) {
    console.error(error);
    return json({ error: 'Feed gagal dimuat.' }, 500);
  }
};

export const POST: APIRoute = async ({ request }) => {
  try {
    const db = await ensureDb();
    await refreshScheduledPosts(db);
    const user = await getCurrentUser(db, request);
    if (!user) return json({ error: 'Masuk dulu untuk share link.' }, 401);
    if (user.status === 'limited') return json({ error: 'Akunmu sedang dibatasi sementara. Hubungi admin.' }, 403);

    const body = await readJson(request);
    const parsed = parseVideoUrl(String(body.url ?? ''));
    const title = String(body.title ?? '').trim().slice(0, 140);
    const niche = String(body.niche ?? user.niche ?? 'Umum').trim().slice(0, 40) || 'Umum';
    if (!parsed) return json({ error: 'Link tidak dikenali. Gunakan link TikTok, YouTube, Facebook, atau Shopee Video.' }, 400);
    if (title.length < 8) return json({ error: 'Judul minimal 8 karakter agar kreator lain paham isi videomu.' }, 400);

    const settings = await getSettings(db);
    const now = new Date();
    const sessionOptions = await getDisplaySessionOptions(db, false, now);
    const requestedSessionId = String(body.session_id ?? '').trim();
    const selectedSession = sessionOptions.find((session) => session.id === requestedSessionId);
    if (sessionOptions.length > 0 && !selectedSession) {
      return json({ error: 'Pilih sesi tampil terlebih dahulu.' }, 400);
    }
    if (selectedSession && selectedSession.remaining <= 0) {
      return json({ error: `Kuota ${selectedSession.name} ${selectedSession.date_label.toLowerCase()} sudah penuh. Pilih sesi lain.` }, 409);
    }
    const today = startOfTodayIso();

    const [activeCount, todayCount, totalCount, balance] = await Promise.all([
      db.execute({
        sql: `SELECT COUNT(*) AS total FROM posts
              WHERE user_id = ? AND is_demo = 0
                AND ((status = 'active' AND expires_at > ?) OR status = 'scheduled')`,
        args: [user.id, now.toISOString()],
      }),
      db.execute({
        sql: `SELECT COUNT(*) AS total FROM posts
              WHERE user_id = ? AND created_at >= ? AND is_demo = 0`,
        args: [user.id, today],
      }),
      db.execute({
        sql: 'SELECT COUNT(*) AS total FROM posts WHERE user_id = ? AND is_demo = 0',
        args: [user.id],
      }),
      getBalance(db, user.id),
    ]);

    if (Number(activeCount.rows[0]?.total ?? 0) >= settings.max_active_posts) {
      return json({ error: `Kamu sudah punya ${settings.max_active_posts} link aktif/terjadwal. Tunggu salah satunya selesai.` }, 409);
    }
    if (Number(todayCount.rows[0]?.total ?? 0) >= settings.daily_post_limit) {
      return json({ error: 'Batas share link hari ini sudah tercapai.' }, 429);
    }

    const isFirstPost = Number(totalCount.rows[0]?.total ?? 0) === 0;
    const cost = isFirstPost ? 0 : settings.post_cost;
    if (balance < cost) {
      return json({ error: `Poin belum cukup. Share link membutuhkan ${cost} poin, poinmu ${balance}. Beri feedback berkualitas dulu.` }, 402);
    }

    const postId = crypto.randomUUID();
    const expiresAt = selectedSession
      ? selectedSession.ends_at
      : new Date(now.getTime() + settings.post_duration_hours * 60 * 60 * 1000).toISOString();
    const postStatus = selectedSession?.state === 'upcoming' ? 'scheduled' : 'active';
    const statements: Array<{ sql: string; args: Array<string | number> }> = [
      selectedSession
        ? {
            sql: `INSERT INTO posts(
                    id, user_id, platform, url, normalized_url, video_id, title, niche,
                    status, is_demo, created_at, expires_at, display_session_id,
                    session_date, scheduled_start_at, scheduled_end_at
                  )
                  SELECT ?, ?, ?, ?, ?, ?, ?, ?, ?, 0, ?, ?, ?, ?, ?, ?
                  WHERE (
                    SELECT COUNT(*) FROM posts
                    WHERE display_session_id = ? AND session_date = ?
                      AND status IN ('scheduled', 'active') AND is_demo = 0
                  ) < ?`,
            args: [
              postId, user.id, parsed.platform, parsed.url, parsed.normalizedUrl, parsed.videoId,
              title, niche, postStatus, now.toISOString(), expiresAt, selectedSession.id,
              selectedSession.session_date, selectedSession.starts_at, selectedSession.ends_at,
              selectedSession.id, selectedSession.session_date, selectedSession.quota,
            ],
          }
        : {
            sql: `INSERT INTO posts(id, user_id, platform, url, normalized_url, video_id, title, niche, status, is_demo, created_at, expires_at)
                  VALUES (?, ?, ?, ?, ?, ?, ?, ?, 'active', 0, ?, ?)`,
            args: [postId, user.id, parsed.platform, parsed.url, parsed.normalizedUrl, parsed.videoId, title, niche, now.toISOString(), expiresAt],
          },
    ];
    if (cost > 0) {
      statements.push({
        sql: `INSERT INTO point_ledger(id, user_id, amount, kind, status, reference_id, idempotency_key, note, created_at)
              SELECT ?, ?, ?, 'post_cost', 'available', ?, ?, 'Biaya share link ke feed', ?
              WHERE EXISTS (SELECT 1 FROM posts WHERE id = ?)`,
        args: [crypto.randomUUID(), user.id, -cost, postId, `post-cost:${postId}`, now.toISOString(), postId],
      });
    }
    const results = await db.batch(statements, 'write');
    if (Number(results[0]?.rowsAffected ?? 0) === 0) {
      return json({ error: `Kuota ${selectedSession?.name ?? 'sesi'} baru saja penuh. Pilih sesi lain.` }, 409);
    }

    return json({
      message: selectedSession
        ? postStatus === 'scheduled'
          ? `Link terjadwal di ${selectedSession.name} ${selectedSession.date_label.toLowerCase()} pukul ${selectedSession.start_time}–${selectedSession.end_time} WIB.${cost ? ` ${cost} poin sudah dipotong.` : ' Link pertama gratis.'}`
          : `Link langsung tampil di ${selectedSession.name} sampai pukul ${selectedSession.end_time} WIB.${cost ? ` ${cost} poin sudah dipotong.` : ' Link pertama gratis.'}`
        : isFirstPost
          ? 'Link pertamamu berhasil masuk feed tanpa biaya poin.'
          : `Link berhasil masuk feed. ${cost} poin sudah dipotong.`,
      post_id: postId,
      balance: balance - cost,
      expires_at: expiresAt,
      status: postStatus,
      session: selectedSession ?? null,
    }, 201);
  } catch (error) {
    console.error(error);
    return json({ error: 'Share link gagal. Periksa linknya lalu coba lagi.' }, 500);
  }
};
