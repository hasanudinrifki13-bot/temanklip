import { handle } from '@astrojs/cloudflare/handler';
import { ensureDb, refreshScheduledPosts } from './lib/db';

export default {
  fetch(request: Request, env: unknown, ctx: unknown) {
    return handle(request, env as never, ctx as never);
  },
  async scheduled() {
    const db = await ensureDb();
    await refreshScheduledPosts(db);
  },
};
