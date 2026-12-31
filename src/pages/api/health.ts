import type { APIRoute } from 'astro';
import { ensureDb, json } from '../../lib/db';

export const prerender = false;

export const GET: APIRoute = async () => {
  try {
    const db = await ensureDb();
    await db.execute('SELECT 1 AS ok');
    return json({ ok: true, service: 'temanklip', time: new Date().toISOString() });
  } catch {
    return json({ ok: false, service: 'temanklip' }, 503);
  }
};
