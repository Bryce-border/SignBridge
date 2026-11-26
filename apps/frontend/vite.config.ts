import { defineConfig } from 'vite';
import vue from '@vitejs/plugin-vue';
import { showcaseLanding } from './showcase';
import { fileURLToPath, URL } from 'node:url';

export default defineConfig({
  plugins: [vue(), showcaseLanding()],
  resolve: {
    alias: {
      '@': fileURLToPath(new URL('./src', import.meta.url)),
      '@signbridge/shared': fileURLToPath(
        new URL('../../packages/shared/src/index.ts', import.meta.url),
      ),
    },
  },
  server: {
    port: 5173,
    strictPort: false,
    proxy: {
      '/api': { target: 'http://127.0.0.1:8787', changeOrigin: true },
      '/ws': { target: 'ws://127.0.0.1:8787', ws: true },
    },
    fs: { allow: ['../..'] },
  },
});
