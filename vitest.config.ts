import { defineConfig } from 'vitest/config';

// Test-only config. Plain esbuild handles JSX, so component tests skip Fast Refresh.
export default defineConfig({
  esbuild: { jsx: 'automatic' },
  test: {
    // Logic tests run in Node; a file that renders components opts into the DOM itself
    environment: 'node',
    include: ['src/**/*.test.{ts,tsx}'],
    setupFiles: ['./src/test/setup.ts'],
  },
});
