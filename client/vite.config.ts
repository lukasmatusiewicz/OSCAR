import path from 'node:path';
import { defineConfig } from 'vite';
import react from '@vitejs/plugin-react';

// https://vitejs.dev/config/
export default defineConfig({
  plugins: [react()],
  resolve: {
    alias: {
      '@oscar/shared': path.resolve(__dirname, '../shared/src'),
      'libphonenumber-js': path.resolve(__dirname, './node_modules/libphonenumber-js'),
      zod: path.resolve(__dirname, './node_modules/zod'),
    },
  },
  server: {
    port: 5173,
    host: true,
    proxy: {
      '/api': {
        target: 'http://localhost:3000',
        changeOrigin: true
      }
    }
  }
});
