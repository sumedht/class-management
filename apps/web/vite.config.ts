import { defineConfig } from 'vite';
import react from '@vitejs/plugin-react';
import tailwindcss from '@tailwindcss/vite';
import { VitePWA } from 'vite-plugin-pwa';

// Demo mode = sample data in the browser, no server. On by default for Vercel builds until the API
// is hosted; set VITE_DEMO_MODE=false in Vercel then. Locally it is off unless VITE_DEMO_MODE=true.
const demoMode =
  process.env.VITE_DEMO_MODE === 'true' ||
  (process.env.VERCEL === '1' && process.env.VITE_DEMO_MODE !== 'false');

export default defineConfig({
  define: { __DEMO_MODE__: JSON.stringify(demoMode) },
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
