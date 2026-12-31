import type { APIRoute } from 'astro';
import { ensureDb, getCurrentUser, isSameOrigin, json, readJson } from '../../lib/db';

export const prerender = false;

const PLATFORMS = ['TikTok', 'Facebook', 'YouTube', 'Shopee Video'];
const NICHES = [
  'Umum', 'Edukasi', 'Tutorial', 'Affiliate', 'Kuliner', 'Komedi',
  'Gaming', 'Musik', 'Bisnis', 'Komunitas', 'Teknologi', 'Lifestyle',
];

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
    const socialProfileUrl = String(body.social_profile_url ?? '').trim();

    if (!PLATFORMS.includes(socialPlatform)) {
      return json({ error: 'Pilih platform utama akun videomu.' }, 400);
    }
    if (!NICHES.includes(niche)) {
      return json({ error: 'Pilih niche utama yang valid.' }, 400);
    }
    try {
      if (socialProfileUrl.length > 500) throw new Error('invalid');
      const profileUrl = new URL(socialProfileUrl);
      if (!['http:', 'https:'].includes(profileUrl.protocol)) throw new Error('invalid');
      const host = profileUrl.hostname.toLowerCase().replace(/^www\./, '');
      const isHost = (domain: string) => host === domain || host.endsWith(`.${domain}`);
      const hostOk = socialPlatform === 'TikTok' ? isHost('tiktok.com')
        : socialPlatform === 'YouTube' ? isHost('youtube.com') || host === 'youtu.be'
        : socialPlatform === 'Facebook' ? isHost('facebook.com') || host === 'fb.watch'
        : isHost('shopee.co.id') || isHost('shopee.com') || host === 'shp.ee';
      if (!hostOk) throw new Error('invalid');
    } catch {
      return json({ error: 'Link profil harus berasal dari platform utama yang dipilih.' }, 400);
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
