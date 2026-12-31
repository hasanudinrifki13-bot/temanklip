import type { APIRoute } from 'astro';
import { clearSessionCookie, destroySession, ensureDb, isSameOrigin, json } from '../../../lib/db';

export const prerender = false;

export const POST: APIRoute = async ({ request }) => {
  if (!isSameOrigin(request)) return json({ error: 'Permintaan tidak valid.' }, 403);
  const db = await ensureDb();
  await destroySession(db, request);
  return new Response(JSON.stringify({ message: 'Sudah keluar.' }), {
    headers: { 'content-type': 'application/json; charset=utf-8', 'set-cookie': clearSessionCookie(request) },
  });
};
