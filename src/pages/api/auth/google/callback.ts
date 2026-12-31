import type { APIRoute } from 'astro';
import {
  clearTemporaryCookie,
  loginOrCreateVerifiedUser,
  timingSafeEqual,
  verifyGoogleIdToken,
} from '../../../../lib/auth';
import { cookieValue, ensureDb, getEnv } from '../../../../lib/db';

export const prerender = false;

function redirectWithCookies(request: Request, path: string, cookies: string[]) {
  const headers = new Headers({
    location: new URL(path, request.url).toString(),
    'cache-control': 'no-store',
  });
  for (const cookie of cookies) headers.append('set-cookie', cookie);
  return new Response(null, { status: 302, headers });
}

export const GET: APIRoute = async ({ request }) => {
  const clearCookies = [
    clearTemporaryCookie('temanklip_google_state', request),
    clearTemporaryCookie('temanklip_google_nonce', request),
    clearTemporaryCookie('temanklip_google_verifier', request),
  ];

  try {
    const url = new URL(request.url);
    const code = url.searchParams.get('code');
    const state = url.searchParams.get('state');
    const expectedState = cookieValue(request, 'temanklip_google_state');
    const nonce = cookieValue(request, 'temanklip_google_nonce');
    const verifier = cookieValue(request, 'temanklip_google_verifier');
    if (!code || !state || !expectedState || !nonce || !verifier || !timingSafeEqual(state, expectedState)) {
      throw new Error('Sesi login Google tidak valid.');
    }

    const clientId = getEnv('GOOGLE_CLIENT_ID');
    const clientSecret = getEnv('GOOGLE_CLIENT_SECRET');
    if (!clientId || !clientSecret) throw new Error('Login Google belum aktif.');

    const redirectUri = new URL('/api/auth/google/callback', request.url).toString();
    const tokenResponse = await fetch('https://oauth2.googleapis.com/token', {
      method: 'POST',
      headers: { 'content-type': 'application/x-www-form-urlencoded' },
      body: new URLSearchParams({
        code,
        client_id: clientId,
        client_secret: clientSecret,
        redirect_uri: redirectUri,
        grant_type: 'authorization_code',
        code_verifier: verifier,
      }),
    });
    const tokenData = await tokenResponse.json().catch(() => ({})) as { id_token?: string; error?: string };
    if (!tokenResponse.ok || !tokenData.id_token) {
      console.error('Google token exchange failed', tokenResponse.status, tokenData.error);
      throw new Error('Login Google gagal diverifikasi.');
    }

    const claims = await verifyGoogleIdToken(tokenData.id_token, nonce);
    const db = await ensureDb();
    const session = await loginOrCreateVerifiedUser(db, request, {
      email: String(claims.email),
      displayName: String(claims.name || claims.email?.split('@')[0] || 'Member TemanKlip'),
      niche: 'Umum',
      provider: 'google',
      googleSub: String(claims.sub),
      avatarUrl: claims.picture ? String(claims.picture) : null,
    });

    return redirectWithCookies(request, '/app', [session.cookie, ...clearCookies]);
  } catch (error) {
    console.error(error);
    return redirectWithCookies(request, '/masuk?error=google-gagal', clearCookies);
  }
};
