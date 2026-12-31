import type { APIRoute } from 'astro';
import { ensureDb, getCurrentUser, json, readJson } from '../../lib/db';

export const prerender = false;

const PLATFORMS = ['TikTok', 'Facebook', 'YouTube', 'Shopee Video'];
const NICHES = [
  'Umum', 'Edukasi', 'Tutorial', 'Affiliate', 'Kuliner', 'Komedi',
  'Gaming', 'Musik', 'Bisnis', 'Komunitas', 'Teknologi', 'Lifestyle',
];

export const POST: APIRoute = async ({ request }) => {
  try {
    const db = await ensureDb();
    const user = await getCurrentUser(db, request);
    if (!user) return json({ error: 'Masuk dulu untuk melengkapi profil.' }, 401);

    const body = await readJson(request);
    const socialPlatform = String(body.social_platform ?? '').trim();
    const niche = String(body.niche ?? '').trim();
    const socialProfileUrl = String(body.social_profile_url ?? '').trim();

    if (!PLATFORMS.includes(socialPlatform)) {
      return json({ error: 'Pilih platform utama akun videomu.' }, 400);
    }
    if (!NICHES.includes(niche)) {
      return json({ error: 'Pilih niche utama yang valid.' }, 400);
    }
    try {
      const profileUrl = new URL(socialProfileUrl);
      if (!['http:', 'https:'].includes(profileUrl.protocol)) throw new Error('invalid');
    } catch {
      return json({ error: 'Link profil/akun video tidak valid.' }, 400);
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
        ? 'Profil berhasil diperbarui.'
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
