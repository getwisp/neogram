import { defineConfig } from 'vite';
import react from '@vitejs/plugin-react';

// Prepared for future @matrix-org/matrix-sdk-crypto-wasm integration
const telegramProxy = {
  '/_tg-api': {
    target: 'https://api.telegram.org',
    changeOrigin: true,
    rewrite: (path: string) => path.replace(/^\/_tg-api/, ''),
  },
};

export default defineConfig({
  plugins: [react()],
  server: {
    proxy: telegramProxy,
  },
  preview: {
    proxy: telegramProxy,
  },
  build: {
    target: 'esnext',
  },
  optimizeDeps: {
    exclude: ['@matrix-org/matrix-sdk-crypto-wasm'],
  },
});
