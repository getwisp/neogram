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
  // Relative, so one build works under getwisp.github.io/neogram/ and at the root of a custom domain
  base: './',
  plugins: [react()],
  server: {
    proxy: telegramProxy,
  },
  preview: {
    proxy: telegramProxy,
  },
  build: {
    target: 'esnext',
    // VITE_DEMO_ONLY=true (see src/config/hosting.ts) leaves out sign-in, so nothing loads the
    // Matrix SDK and its 7.8 MB crypto module is not bundled
    rollupOptions: process.env.VITE_DEMO_ONLY === 'true' ? { external: ['@matrix-org/matrix-sdk-crypto-wasm'] } : {},
  },
  optimizeDeps: {
    exclude: ['@matrix-org/matrix-sdk-crypto-wasm'],
  },
});
