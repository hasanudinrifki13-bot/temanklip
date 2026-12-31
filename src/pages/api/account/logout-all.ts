import type { APIRoute } from 'astro';
import { clearSessionCookie, ensureDb, getCurrentUser, isSameOrigin, json } from '../../../lib/db';

export const prerender = false;

export const POST: APIRoute = async ({ request }) => {
  if (!isSameOrigin(request)) return json({ error: 'Permintaan tidak valid.' }, 403);
  const db = await ensureDb();
  const user = await getCurrentUser(db, request);
  if (!user) return json({ error: 'Masuk dulu.' }, 401);
  await db.execute({ sql: 'DELETE FROM sessions WHERE user_id = ?', args: [user.id] });
  return new Response(JSON.stringify({ message: 'Semua perangkat sudah dikeluarkan.' }), {
    headers: { 'content-type': 'application/json; charset=utf-8', 'set-cookie': clearSessionCookie(request) },
  });
};
