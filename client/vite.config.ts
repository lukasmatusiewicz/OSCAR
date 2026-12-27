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
  build: {
    rollupOptions: {
      output: {
        manualChunks(id: string) {
          const normalized = id.replace(/\\/g, '/');
          if (
            normalized.includes('/node_modules/firebase/') ||
            normalized.includes('/node_modules/@firebase/')
          ) {
            return 'firebase';
          }
          if (normalized.includes('/node_modules/libphonenumber-js/')) {
            return 'libphonenumber';
          }
          if (normalized.includes('/node_modules/zod/')) {
            return 'zod';
          }
          if (normalized.includes('/node_modules/fflate/')) {
            return 'fflate';
          }
          if (normalized.includes('/node_modules/pdfjs-dist/')) {
            return 'pdfjs';
          }
          if (
            normalized.includes('/node_modules/react/') ||
            normalized.includes('/node_modules/react-dom/')
          ) {
            return 'react-vendor';
          }
          return undefined;
        },
      },
    },
  },
  server: {
    port: 5173,
    host: true,
    proxy: {
      '/api': {
        target: 'http://localhost:3000',
        changeOrigin: true,
      },
    },
  },
});
