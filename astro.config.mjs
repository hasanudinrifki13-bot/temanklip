import { defineConfig } from 'astro/config';
import cloudflare from '@astrojs/cloudflare';

export default defineConfig({
  output: 'server',
  adapter: cloudflare(),
  vite: {
    optimizeDeps: {
      // Vite scanner tidak memahami frontmatter .astro; batasi scan ke modul TS.
      entries: ['src/**/*.ts'],
    },
  },
  server: {
    host: true,
    port: 4321,
  },
});
