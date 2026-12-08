import react from '@vitejs/plugin-react'
import tailwindcss from '@tailwindcss/vite'
import { defineConfig } from 'vite'
import { VitePWA } from 'vite-plugin-pwa'

// https://vite.dev/config/
export default defineConfig({
  plugins: [
    react(),
    tailwindcss(),
    VitePWA({
      strategies: 'injectManifest',
      srcDir: 'src',
      filename: 'service-worker.js',
      injectRegister: false,
      registerType: 'prompt',
      includeAssets: [
        'offline.html',
        'favicon.ico',
        'favicon.svg',
        'favicon-16x16.png',
        'favicon-32x32.png',
        'icons/apple-touch-icon.png',
      ],
      manifest: {
        name: 'The Play Club',
        short_name: 'Play Club',
        description: 'Where the Game Never Stops',
        start_url: '/',
        scope: '/',
        display: 'standalone',
        orientation: 'portrait',
        theme_color: '#090b0f',
        background_color: '#090b0f',
        categories: ['sports', 'health', 'lifestyle'],
        icons: [
          { src: '/icons/play-club-192.png', sizes: '192x192', type: 'image/png', purpose: 'any' },
          { src: '/icons/play-club-512.png', sizes: '512x512', type: 'image/png', purpose: 'any' },
          { src: '/icons/play-club-maskable-512.png', sizes: '512x512', type: 'image/png', purpose: 'maskable' },
        ],
      },
      injectManifest: {
        globPatterns: ['**/*.{html,js,css,svg,png,ico,webp,woff2}'],
        globIgnores: ['**/node_modules/**'],
        maximumFileSizeToCacheInBytes: 5 * 1024 * 1024,
      },
    }),
  ],
})
