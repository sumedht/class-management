import { defineConfig } from 'vite';
import react from '@vitejs/plugin-react';
import tailwindcss from '@tailwindcss/vite';
import { VitePWA } from 'vite-plugin-pwa';

/**
 * THE data switch: VITE_DATA_SOURCE = 'api' (real backend at /api/v1) or 'demo' (built-in sample
 * data, no server, nothing saved). Change it in one place: the environment where the app is built
 * (Vercel: Project settings > Environment Variables; locally: apps/web/.env.local or the shell).
 * If it is not set: Vercel builds use 'demo' (no API is hosted yet), local builds use 'api'.
 */
const dataSource = process.env.VITE_DATA_SOURCE ?? (process.env.VERCEL === '1' ? 'demo' : 'api');
if (dataSource !== 'api' && dataSource !== 'demo')
  throw new Error(`VITE_DATA_SOURCE must be 'api' or 'demo', not '${dataSource}'`);

export default defineConfig({
  define: { __DEMO_MODE__: JSON.stringify(dataSource === 'demo') },
  plugins: [
    react(),
    tailwindcss(),
    VitePWA({
      registerType: 'autoUpdate',
      // Never answer API calls from the offline cache.
      workbox: {
        navigateFallbackDenylist: [/^\/api\//],
        // The Excel/PDF libraries (~2.5 MB) load only when someone downloads a file; don't
        // make every install fetch them up front.
        globIgnores: ['**/exceljs*.js', '**/pdfmake*.js', '**/vfs_fonts*.js'],
      },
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
