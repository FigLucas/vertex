import { createRequire } from 'node:module';
import { dirname, resolve } from 'node:path';
import { defineConfig } from 'vite';
import react from '@vitejs/plugin-react';

const require = createRequire(import.meta.url);

export default defineConfig({
  plugins: [react()],
  cacheDir: process.env.VERTEX_VITE_CACHE_DIR,
  server: {
    proxy: { '/api': process.env.VERTEX_DEV_API_URL || 'http://127.0.0.1:8000' },
  },
  resolve: {
    // The published bundle contains worker URLs pointing to its build's public
    // directory. Build the shipped source so Vite resolves those workers here.
    alias: {
      'helios-web': resolve(dirname(require.resolve('helios-web')), '../src/index.js'),
    },
  },
  optimizeDeps: {
    exclude: ['helios-web', 'helios-network'],
  },
});
