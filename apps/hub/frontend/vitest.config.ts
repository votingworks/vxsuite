import { defineConfig } from '../../../vitest.config.shared.mjs';

export default defineConfig({
  test: {
    environment: 'jsdom',
    setupFiles: ['test/setup.ts'],

    coverage: {
      exclude: [
        'src/stubs/*',
        'src/**/*.d.ts',
        'src/index.tsx',
        '**/*.test.ts',
        '**/*.test.tsx',
      ],
    },
    env: {
      // Vite automatically sets it to '/', which we don't want in tests.
      BASE_URL: process.env.BASE_URL ?? '',
    },
  },
});
