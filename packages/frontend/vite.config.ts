import { defineConfig } from 'vite';
import { readFileSync } from 'node:fs';
import react from '@vitejs/plugin-react';
import path from 'path';
import { fileURLToPath } from 'url';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);

const cert = process.env['PI_LOCAL_TLS_CERT'];
const key = process.env['PI_LOCAL_TLS_KEY'];
if (!!cert !== !!key) throw new Error('Provide both local TLS files');

export default defineConfig({
  plugins: [react()],
  resolve: {
    alias: {
      '@': path.resolve(__dirname, 'src'),
      '@components': path.resolve(__dirname, 'src/components'),
      '@features': path.resolve(__dirname, 'src/features'),
      '@lib': path.resolve(__dirname, 'src/lib'),
      '@hooks': path.resolve(__dirname, 'src/hooks'),
      '@routes': path.resolve(__dirname, 'src/routes'),
    },
  },
  server: cert && key ? {
    host: '127.0.0.1',
    port: 3443,
    strictPort: true,
    https: { cert: readFileSync(cert), key: readFileSync(key) },
    proxy: { '/v1/api': { target: 'http://127.0.0.1:3001', changeOrigin: true } },
  } : {
    port: 5173,
    proxy: {
      '/api': {
        target: 'http://localhost:3001',
        changeOrigin: true,
      },
    },
  },
  build: {
    outDir: 'dist',
    // Keep maps for debugging without requesting unpublished files from the SPA fallback.
    sourcemap: 'hidden',
    rollupOptions: {
      output: {
        manualChunks: {
          vendor: ['react', 'react-dom', 'react-router-dom'],
          axios: ['axios'],
        },
      },
    },
  },
});
