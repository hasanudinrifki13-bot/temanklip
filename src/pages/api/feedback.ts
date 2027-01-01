import type { APIRoute } from 'astro';
import {
  ensureDb,
  getBalance,
  getCurrentUser,
  getSettings,
  isSameOrigin,
  json,
  notifyUser,
  normalizeText,
  platformSlug,
  readJson,
  startOfTodayIso,
} from '../../lib/db';

export const prerender = false;

const ASPECTS = ['Hook', 'Visual', 'Audio', 'Caption', 'Alur', 'CTA', 'Produk'];
const GENERIC = [
  'mantap kak', 'keren kak', 'saling support', 'support balik', 'done kak',
  'sudah mampir', 'hadir kak', 'semangat kak', 'bagus banget', 'nice video',
];

export const POST: APIRoute = async ({ request }) => {
  try {
    if (!isSameOrigin(request)) return json({ error: 'Permintaan tidak valid.' }, 403);
    const db = await ensureDb();
    const user = await getCurrentUser(db, request);
    if (!user) return json({ error: 'Masuk dulu untuk memberi feedback.' }, 401);

    const body = await readJson(request);
    if (body.__too_large) return json({ error: 'Data terlalu besar.' }, 413);
    const postId = String(body.post_id ?? '');
    const aspect = String(body.aspect ?? 'Hook');
    const text = String(body.body ?? '').trim().slice(0, 600);
    const normalized = normalizeText(text);

    if (!ASPECTS.includes(aspect)) return json({ error: 'Pilih aspek feedback yang valid.' }, 400);
    if (text.length < 40) return json({ error: 'Feedback minimal 40 karakter dan harus spesifik.' }, 400);
    if (GENERIC.some((phrase) => normalized === phrase || normalized.startsWith(`${phrase} `) && normalized.length < 70)) {
      return json({ error: 'Feedback terlalu generik. Jelaskan bagian yang bagus atau perlu diperbaiki.' }, 400);
    }

    const postResult = await db.execute({
      sql: `SELECT id, user_id, platform, is_demo, status, expires_at, title FROM posts WHERE id = ?`,
      args: [postId],
    });
    const post = postResult.rows[0];
    if (!post || post.status !== 'active' || String(post.expires_at) <= new Date().toISOString()) {
      return json({ error: 'Video ini sudah tidak aktif di feed.' }, 404);
    }
    if (String(post.user_id) === user.id) return json({ error: 'Kamu tidak bisa memberi feedback ke videomu sendiri.' }, 400);
    if (String(post.platform) !== platformSlug(user.social_platform)) {
      return json({ error: `Tugasmu mengikuti platform utama ${user.social_platform || 'yang dipilih di profil'}. Video ini dari platform lain.` }, 403);
    }

    const settings = await getSettings(db);
    const today = startOfTodayIso();
    const [existing, duplicateText, todayAwarded, pairToday] = await Promise.all([
      db.execute({
        sql: 'SELECT id FROM feedback WHERE post_id = ? AND user_id = ?',
        args: [postId, user.id],
      }),
      db.execute({
        sql: 'SELECT id FROM feedback WHERE user_id = ? AND normalized_body = ? LIMIT 1',
        args: [user.id, normalized],
      }),
      db.execute({
        sql: `SELECT COUNT(*) AS total FROM feedback
              WHERE user_id = ? AND created_at >= ? AND points_awarded > 0`,
        args: [user.id, today],
      }),
      db.execute({
        sql: `SELECT COUNT(*) AS total FROM feedback f JOIN posts p ON p.id = f.post_id
              WHERE f.user_id = ? AND p.user_id = ? AND f.created_at >= ? AND f.points_awarded > 0`,
        args: [user.id, String(post.user_id), today],
      }),
    ]);

    if (existing.rows.length) return json({ error: 'Kamu sudah memberi feedback untuk video ini.' }, 409);
    if (duplicateText.rows.length) return json({ error: 'Feedback yang sama persis sudah pernah kamu kirim. Tulis masukan baru yang spesifik.' }, 409);

    const isDemo = Number(post.is_demo) === 1;
    const dailyReached = Number(todayAwarded.rows[0]?.total ?? 0) >= settings.daily_feedback_limit;
    const pairReached = Number(pairToday.rows[0]?.total ?? 0) >= settings.pair_daily_limit;
    const points = isDemo || dailyReached || pairReached ? 0 : settings.feedback_points;
    const feedbackId = crypto.randomUUID();
    const now = new Date().toISOString();
    const statements: Array<{ sql: string; args: Array<string | number> }> = [
      {
        sql: `INSERT INTO feedback(id, post_id, user_id, aspect, body, normalized_body, helpful, points_awarded, created_at)
              SELECT ?, ?, ?, ?, ?, ?, 0, ?, ?
              WHERE NOT EXISTS (SELECT 1 FROM feedback WHERE user_id = ? AND normalized_body = ?)
                AND EXISTS (SELECT 1 FROM posts WHERE id = ? AND status = 'active' AND expires_at > ?)
                AND (? = 0 OR (
                  (SELECT COUNT(*) FROM feedback WHERE user_id = ? AND created_at >= ? AND points_awarded > 0) < ?
                  AND (SELECT COUNT(*) FROM feedback f JOIN posts p ON p.id = f.post_id
                       WHERE f.user_id = ? AND p.user_id = ? AND f.created_at >= ? AND f.points_awarded > 0) < ?
                ))`,
        args: [feedbackId, postId, user.id, aspect, text, normalized, points, now,
          user.id, normalized, postId, now, points,
          user.id, today, settings.daily_feedback_limit,
          user.id, String(post.user_id), today, settings.pair_daily_limit],
      },
    ];
    if (points > 0) {
      statements.push({
        sql: `INSERT INTO point_ledger(id, user_id, amount, kind, status, reference_id, idempotency_key, note, created_at)
              SELECT ?, ?, ?, 'feedback', 'available', ?, ?, 'Feedback berkualitas', ?
              WHERE EXISTS (SELECT 1 FROM feedback WHERE id = ?)`,
        args: [crypto.randomUUID(), user.id, points, feedbackId, `feedback:${feedbackId}`, now, feedbackId],
      });
    }
    const results = await db.batch(statements, 'write');
    if (Number(results[0]?.rowsAffected ?? 0) === 0) {
      return json({ error: 'Feedback berubah karena batas harian/duplikat. Muat ulang lalu coba lagi.' }, 409);
    }
    if (!isDemo) {
      await notifyUser(db, String(post.user_id), 'feedback', 'Feedback baru masuk',
        `${user.display_name} memberi feedback ${aspect} untuk “${String(post.title)}”.`, '/app#feedback');
    }

    const balance = await getBalance(db, user.id);
    const message = isDemo
      ? 'Feedback latihan tersimpan. Kartu contoh tidak memberi poin.'
      : dailyReached
        ? 'Feedback tersimpan. Batas poin feedback hari ini sudah tercapai.'
        : pairReached
          ? 'Feedback tersimpan. Batas poin untuk kreator yang sama hari ini sudah tercapai.'
          : `Feedback tersimpan. Kamu mendapat ${points} poin.`;
    return json({ message, points, balance }, 201);
  } catch (error) {
    console.error(error);
    return json({ error: 'Feedback gagal dikirim. Coba lagi sebentar.' }, 500);
  }
};

export const PATCH: APIRoute = async ({ request }) => {
  try {
    if (!isSameOrigin(request)) return json({ error: 'Permintaan tidak valid.' }, 403);
    const db = await ensureDb();
    const user = await getCurrentUser(db, request);
    if (!user) return json({ error: 'Masuk dulu.' }, 401);
    const body = await readJson(request);
    if (body.__too_large) return json({ error: 'Data terlalu besar.' }, 413);
    const feedbackId = String(body.feedback_id ?? '');
    const result = await db.execute({
      sql: `SELECT f.id, f.user_id AS author_id, f.helpful, p.user_id AS owner_id
            FROM feedback f JOIN posts p ON p.id = f.post_id WHERE f.id = ?`,
      args: [feedbackId],
    });
    const row = result.rows[0];
    if (!row) return json({ error: 'Feedback tidak ditemukan.' }, 404);
    if (String(row.owner_id) !== user.id) return json({ error: 'Hanya pemilik video yang bisa menandai feedback membantu.' }, 403);
    if (Number(row.helpful) === 1) return json({ message: 'Feedback ini sudah ditandai membantu.' });

    const settings = await getSettings(db);
    const today = startOfTodayIso();
    const bonusToday = await db.execute({
      sql: `SELECT COUNT(*) AS total FROM point_ledger
            WHERE user_id = ? AND kind = 'helpful_bonus' AND created_at >= ?`,
      args: [String(row.author_id), today],
    });
    const bonus = Number(bonusToday.rows[0]?.total ?? 0) >= 5 ? 0 : settings.helpful_bonus;
    const now = new Date().toISOString();
    const statements: Array<{ sql: string; args: Array<string | number> }> = [
      { sql: 'UPDATE feedback SET helpful = 1 WHERE id = ? AND helpful = 0', args: [feedbackId] },
    ];
    if (bonus > 0) {
      statements.push({
        sql: `INSERT INTO point_ledger(id, user_id, amount, kind, status, reference_id, idempotency_key, note, created_at)
              SELECT ?, ?, ?, 'helpful_bonus', 'available', ?, ?, 'Feedback ditandai sangat membantu', ?
              WHERE EXISTS (SELECT 1 FROM feedback WHERE id = ? AND helpful = 1)
                AND NOT EXISTS (SELECT 1 FROM point_ledger WHERE idempotency_key = ?)
                AND (SELECT COUNT(*) FROM point_ledger WHERE user_id = ? AND kind = 'helpful_bonus' AND created_at >= ?) < 5`,
        args: [crypto.randomUUID(), String(row.author_id), bonus, feedbackId, `helpful:${feedbackId}`, now,
          feedbackId, `helpful:${feedbackId}`, String(row.author_id), today],
      });
    }
    const results = await db.batch(statements, 'write');
    if (Number(results[0]?.rowsAffected ?? 0) === 0) {
      return json({ message: 'Feedback ini sudah ditandai membantu.' });
    }
    const bonusGranted = bonus > 0 && Number(results[1]?.rowsAffected ?? 0) > 0;
    if (bonusGranted) {
      await notifyUser(db, String(row.author_id), 'helpful_bonus', 'Bonus feedback membantu',
        `Feedbackmu ditandai sangat membantu. Kamu mendapat bonus ${bonus} poin.`, '/app#profil');
    }
    return json({ message: bonusGranted ? `Feedback ditandai membantu. Penulisnya mendapat bonus ${bonus} poin.` : 'Feedback ditandai membantu.' });
  } catch (error) {
    console.error(error);
    return json({ error: 'Gagal menandai feedback.' }, 500);
  }
};
