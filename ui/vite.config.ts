import { defineConfig } from 'vite';
import react from '@vitejs/plugin-react';

export default defineConfig({
  plugins: [react()],
  server: {
    proxy: {
      '/api': 'http://localhost:3050',
      '/images': 'http://localhost:3050',
      '/health': 'http://localhost:3050',
      '/metrics': 'http://localhost:3050',
      '/webhooks': 'http://localhost:3050',
    },
  },
  build: {
    outDir: '../dist-ui',
    // dist-ui lives outside the Vite root, so stale hashed bundles pile up
    // unless we opt in to emptying it.
    emptyOutDir: true,
  },
});
