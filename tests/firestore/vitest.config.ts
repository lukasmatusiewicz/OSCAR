import { fileURLToPath } from 'node:url';

export default {
  root: fileURLToPath(new URL('../..', import.meta.url)),
  test: {
    include: ['tests/firestore/**/*.spec.ts'],
    testTimeout: 15000,
    hookTimeout: 15000,
  },
};
