export default defineNuxtConfig({
  compatibilityDate: '2026-11-01',
  ssr: false,
  devtools: { enabled: false },
  modules: ['@nuxt/ui', 'nuxt-auth-utils'],
  css: ['~/assets/css/main.css'],

  app: {
    head: {
      title: 'SupportChat',
      htmlAttrs: { lang: 'id' },
    },
  },

  // Semua nilai diisi lewat env NUXT_* (lihat .env.example)
  runtimeConfig: {
    databaseUrl: '',
    storageDir: './storage',
    openwa: {
      baseUrl: '',
      apiKey: '',
      session: '',
      webhookSecret: '',
    },
    public: {
      /** URL publik SupportChat untuk link di pesan pengingat, mis. https://support.inotive.my.id */
      appUrl: '',
    },
    session: {
      name: 'sc-session',
      maxAge: 60 * 60 * 24 * 7,
      cookie: { sameSite: 'lax', httpOnly: true },
    },
  },
})
