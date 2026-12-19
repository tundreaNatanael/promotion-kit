import react from '@vitejs/plugin-react';
import { defineConfig } from 'vite';

// `npm run dev` builds once and serves everything from `wrangler dev` (port 8787).
// `npm run dev:ui` gives hot reload for the React app; run `wrangler dev` alongside it
// for the API, which this proxies to.
export default defineConfig({
  plugins: [react()],
  build: { outDir: 'dist', emptyOutDir: true },
  server: {
    proxy: {
      '/api': 'http://localhost:8787',
      '/media': 'http://localhost:8787',
    },
  },
});
