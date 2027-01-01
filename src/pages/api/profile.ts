import type { APIRoute } from 'astro';
import { ensureDb, getCurrentUser, isSameOrigin, json, normalizeSocialProfileUrl, readJson, SOCIAL_NICHES, SOCIAL_PLATFORMS } from '../../lib/db';

export const prerender = false;


export const POST: APIRoute = async ({ request }) => {
  try {
    if (!isSameOrigin(request)) return json({ error: 'Permintaan tidak valid.' }, 403);
    const db = await ensureDb();
    const user = await getCurrentUser(db, request);
    if (!user) return json({ error: 'Masuk dulu untuk melengkapi profil.' }, 401);

    const body = await readJson(request);
    if (body.__too_large) return json({ error: 'Data terlalu besar.' }, 413);
    const socialPlatform = String(body.social_platform ?? '').trim();
    const niche = String(body.niche ?? '').trim();
    const socialProfileUrl = normalizeSocialProfileUrl(socialPlatform, String(body.social_profile_url ?? ''));

    if (!(SOCIAL_PLATFORMS as readonly string[]).includes(socialPlatform)) {
      return json({ error: 'Pilih platform utama akun videomu.' }, 400);
    }
    if (!(SOCIAL_NICHES as readonly string[]).includes(niche)) {
      return json({ error: 'Pilih niche utama yang valid.' }, 400);
    }
    if (!socialProfileUrl) {
      return json({ error: 'Link atau nama profil harus berasal dari platform utama yang dipilih.' }, 400);
    }
    const now = new Date().toISOString();
    await db.execute({
      sql: `UPDATE users SET
              social_platform = ?, niche = ?, social_profile_url = ?,
              profile_completed_at = COALESCE(profile_completed_at, ?)
            WHERE id = ?`,
      args: [socialPlatform, niche, socialProfileUrl, now, user.id],
    });

    return json({
      message: user.profile_completed_at
        ? `Profil berhasil diperbarui. Tugas Cari Poin sekarang hanya menampilkan ${socialPlatform}.`
        : 'Profil lengkap. Sekarang kamu bisa share link video pertamamu.',
      profile: {
        social_platform: socialPlatform,
        niche,
        social_profile_url: socialProfileUrl,
        profile_completed_at: user.profile_completed_at ?? now,
      },
    });
  } catch (error) {
    console.error(error);
    return json({ error: 'Profil gagal disimpan. Coba lagi sebentar.' }, 500);
  }
};
