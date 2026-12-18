import { defineConfig } from 'vitest/config';

export default defineConfig({
  // Relative base so the app works at https://<user>.github.io/<any-repo-name>/
  base: './',
  build: { sourcemap: false, target: 'es2022' },
  test: { environment: 'node', include: ['tests/**/*.test.ts'] },
});
