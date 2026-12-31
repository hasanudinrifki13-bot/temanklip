import type { APIRoute } from 'astro';
import { authProviders } from '../../../lib/auth';
import { json } from '../../../lib/db';

export const prerender = false;

export const GET: APIRoute = async () => json({ providers: authProviders() });
