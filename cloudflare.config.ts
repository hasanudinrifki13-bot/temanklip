export default {
  worker: {
    name: 'temanklip',
    compatibilityDate: '2025-01-01',
    env: {
      TURSO_DATABASE_URL: { type: 'secret' },
      TURSO_AUTH_TOKEN: { type: 'secret' },
      ADMIN_PASSWORD: { type: 'secret' },
      SESSION_SECRET: { type: 'secret' },
      GOOGLE_CLIENT_ID: { type: 'secret' },
      GOOGLE_CLIENT_SECRET: { type: 'secret' },
      RESEND_API_KEY: { type: 'secret' },
      EMAIL_FROM: { type: 'secret' },
    },
  },
};
