import { defineConfig } from '../../../vitest.config.shared.mjs';

export default defineConfig({
  test: {
    setupFiles: ['test/setup.ts'],
    coverage: {
      exclude: [
        'src/configure_sentry.ts',
        // Dev-only CLI entry points for the `scripts/` launchers.
        'src/scripts/**',
        'src/index.ts',
        '**/*.test.ts',
      ],
    },
    env: {
      // Vite automatically sets it to '/', which we don't want in tests.
      BASE_URL: process.env.BASE_URL ?? '',
    },
  },
});
