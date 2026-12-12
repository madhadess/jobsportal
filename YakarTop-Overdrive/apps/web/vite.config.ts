import { defineConfig } from 'vite';
import react from '@vitejs/plugin-react';
import { resolve } from 'node:path';

// Üretilmiş varlıklar (karakterler, ses, arayüz) depo kökündeki assets/ klasöründen servis edilir.
export default defineConfig({
  plugins: [react()],
  publicDir: resolve(__dirname, '../../assets'),
  base: process.env.YT_BASE ?? '/',
  server: {
    port: 5173,
    host: true,
  },
  build: {
    outDir: 'dist',
    target: 'es2022',
    chunkSizeWarningLimit: 4000,
    sourcemap: process.env.YT_SOURCEMAP === '1',
    minify: process.env.YT_MINIFY !== '0',
  },
  optimizeDeps: { exclude: ['@dimforge/rapier3d-compat'] },
});
