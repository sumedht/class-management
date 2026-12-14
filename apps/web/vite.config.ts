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
    // The real API will live at /api/v1; proxy it here once the server exists.
    // proxy: { '/api': 'http://localhost:3000' },
  },
});
