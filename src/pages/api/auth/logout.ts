import type { APIRoute } from 'astro';
import { clearSessionCookie, destroySession, ensureDb } from '../../../lib/db';

export const prerender = false;

export const POST: APIRoute = async ({ request }) => {
  const db = await ensureDb();
  await destroySession(db, request);
  return new Response(JSON.stringify({ message: 'Sudah keluar.' }), {
    headers: { 'content-type': 'application/json; charset=utf-8', 'set-cookie': clearSessionCookie(request) },
  });
};
