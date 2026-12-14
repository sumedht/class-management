import { defineConfig } from 'vite';
import react from '@vitejs/plugin-react';
import tailwindcss from '@tailwindcss/vite';
import { VitePWA } from 'vite-plugin-pwa';

export default defineConfig({
  plugins: [
    react(),
    tailwindcss(),
    VitePWA({
      registerType: 'autoUpdate',
      // Never answer API calls from the offline cache.
      workbox: { navigateFallbackDenylist: [/^\/api\//] },
      includeAssets: ['logo.png', 'icon.svg'],
      manifest: {
        name: 'Kshirsagar Admin',
        short_name: 'KC Admin',
        description: 'Attendance, fees & parent updates',
        theme_color: '#075095',
        background_color: '#F8FAFC',
        display: 'standalone',
        start_url: '/',
        icons: [{ src: 'icon.svg', sizes: 'any', type: 'image/svg+xml', purpose: 'any maskable' }],
      },
    }),
  ],
  server: {
    // The API (apps/api) runs on port 3000; same-origin proxy keeps the session cookie simple.
    proxy: { '/api': process.env.API_URL ?? 'http://localhost:3000' },
  },
  preview: {
    proxy: { '/api': process.env.API_URL ?? 'http://localhost:3000' },
  },
});
