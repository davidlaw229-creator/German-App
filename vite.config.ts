import { defineConfig } from 'vitest/config';

export default defineConfig({
  // Relative base so the app works at https://<user>.github.io/<any-repo-name>/
  base: './',
  define: {
    __BUILD__: JSON.stringify(
      new Date().toLocaleString('en-GB', { day: 'numeric', month: 'short', hour: '2-digit', minute: '2-digit', timeZone: 'Asia/Jerusalem' }),
    ),
  },
  build: { sourcemap: false, target: 'es2022' },
  test: { environment: 'node', include: ['tests/**/*.test.ts'] },
});
