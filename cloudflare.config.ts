import { bindings, defineConfig, triggers } from 'cf/config';

export default defineConfig({
  worker: {
    name: 'temanklip',
    compatibilityDate: '2026-12-31',
    entrypoint: './src/worker.ts',
    triggers: [triggers.scheduled({ schedule: '* * * * *' })],
    env: {
      // Hanya secret wajib. Google/OTP sedang nonaktif; tambahkan binding-nya lagi saat diaktifkan.
      TURSO_DATABASE_URL: bindings.secret(),
      TURSO_AUTH_TOKEN: bindings.secret(),
      ADMIN_PASSWORD: bindings.secret(),
      SESSION_SECRET: bindings.secret(),
      // Namespace yang sudah terprovision di Cloudflare; ID ini bukan secret.
      SESSION: bindings.kv({ id: '55a30b497a704bba83c963fd7ebc6998' }),
    },
  },
});
