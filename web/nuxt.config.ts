// Absolute site URL for link previews (og:image must be absolute). Set at build time,
// e.g. SITE_URL=https://solitaire.example.com. Falls back to relative URLs.
const site = (process.env.SITE_URL ?? '').replace(/\/$/, '')
const title = 'OpenSolitaire'
const description = 'Race your friends through the same deal. Identical, winnable solitaire for everyone.'

export default defineNuxtConfig({
  ssr: false,
  compatibilityDate: '2026-01-01',
  devtools: { enabled: false },
  css: ['@fontsource-variable/inter', '@fontsource-variable/sora', '~/assets/main.css'],
  runtimeConfig: {
    // Set NUXT_PUBLIC_PB_URL=http://127.0.0.1:8090 in dev. Empty = same origin (production).
    public: { pbUrl: '' },
  },
  app: {
    head: {
      title,
      htmlAttrs: { lang: 'en' },
      meta: [
        { name: 'viewport', content: 'width=device-width, initial-scale=1, maximum-scale=1, user-scalable=no, viewport-fit=cover' },
        { name: 'theme-color', content: '#0d201a' },
        { name: 'description', content: description },
        { property: 'og:type', content: 'website' },
        { property: 'og:site_name', content: title },
        { property: 'og:title', content: 'Race me at OpenSolitaire' },
        { property: 'og:description', content: description },
        { property: 'og:image', content: `${site}/og.png` },
        { property: 'og:image:width', content: '1200' },
        { property: 'og:image:height', content: '630' },
        { property: 'og:image:alt', content: 'OpenSolitaire: race your friends through the same deal' },
        { name: 'twitter:card', content: 'summary_large_image' },
      ],
      link: [
        { rel: 'icon', type: 'image/svg+xml', href: '/favicon.svg' },
        { rel: 'apple-touch-icon', href: '/apple-touch-icon.png' },
      ],
    },
  },
})
