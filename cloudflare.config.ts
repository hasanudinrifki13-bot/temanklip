import { bindings, defineConfig } from 'cf/config';

export default defineConfig({
  worker: {
    name: 'temanklip',
    compatibilityDate: '2026-12-31',
    env: {
      // Hanya secret wajib. Google/OTP sedang nonaktif; tambahkan binding-nya lagi saat diaktifkan.
      TURSO_DATABASE_URL: bindings.secret(),
      TURSO_AUTH_TOKEN: bindings.secret(),
      ADMIN_PASSWORD: bindings.secret(),
      SESSION_SECRET: bindings.secret(),
    },
  },
});
