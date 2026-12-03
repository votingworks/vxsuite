import { defineConfig } from '../../../vitest.config.shared.mjs';

export default defineConfig({
  test: {
    environment: 'jsdom',
    setupFiles: ['test/setup.ts'],

    coverage: {
      exclude: [
        'src/**/*.d.ts',
        'src/index.tsx',
        'src/polyfills.ts',
        'src/stubs/*',
        'src/*.test.tsx',
      ],
    },
  },
});
