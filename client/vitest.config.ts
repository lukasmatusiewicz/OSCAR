import path from 'node:path';
import { defineConfig } from 'vitest/config';
import react from '@vitejs/plugin-react';

export default defineConfig({
  plugins: [react()],
  resolve: {
    alias: {
      '@oscar/shared': path.resolve(import.meta.dirname, '../shared/src'),
      'libphonenumber-js': path.resolve(import.meta.dirname, './node_modules/libphonenumber-js'),
      zod: path.resolve(import.meta.dirname, './node_modules/zod'),
    },
  },
  test: {
    globals: true,
    environment: 'jsdom',
    env: {
      VITE_API_URL: '',
      VITE_API_BASE_URL: '',
      VITE_GATEWAY_URL: '',
      VITE_FIREBASE_API_KEY: '',
      VITE_NER_WORKER_URL: '',
    },
    setupFiles: ['./tests/setup.ts'],
    coverage: {
      provider: 'v8',
      reporter: ['text', 'json', 'html', 'lcov'],
      include: ['src/**/*.{ts,tsx}'],
      exclude: ['src/main.tsx', 'src/vite-env.d.ts', 'src/types/**'],
      thresholds: {
        lines: 90,
        functions: 90,
        branches: 90,
        statements: 90,
      },
    },
  },
});
