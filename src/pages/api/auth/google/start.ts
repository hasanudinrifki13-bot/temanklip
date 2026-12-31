import type { APIRoute } from 'astro';
import { authProviders, pkceChallenge, randomToken, temporaryCookie } from '../../../../lib/auth';
import { getEnv } from '../../../../lib/db';

export const prerender = false;

export const GET: APIRoute = async ({ request }) => {
  if (!authProviders().google) {
    return Response.redirect(new URL('/masuk?error=google-belum-aktif', request.url), 302);
  }

  const state = randomToken(32);
  const nonce = randomToken(32);
  const verifier = randomToken(48);
  const redirectUri = new URL('/api/auth/google/callback', request.url).toString();
  const params = new URLSearchParams({
    client_id: getEnv('GOOGLE_CLIENT_ID')!,
    redirect_uri: redirectUri,
    response_type: 'code',
    scope: 'openid email profile',
    state,
    nonce,
    code_challenge: await pkceChallenge(verifier),
    code_challenge_method: 'S256',
    prompt: 'select_account',
  });

  const headers = new Headers({
    location: `https://accounts.google.com/o/oauth2/v2/auth?${params}`,
    'cache-control': 'no-store',
  });
  headers.append('set-cookie', temporaryCookie('temanklip_google_state', state, request));
  headers.append('set-cookie', temporaryCookie('temanklip_google_nonce', nonce, request));
  headers.append('set-cookie', temporaryCookie('temanklip_google_verifier', verifier, request));
  return new Response(null, { status: 302, headers });
};
