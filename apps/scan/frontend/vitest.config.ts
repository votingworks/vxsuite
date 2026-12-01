import { defineConfig } from '../../../vitest.config.shared.mjs';

export default defineConfig({
  test: {
    environment: 'jsdom',
    setupFiles: ['test/setup.ts'],

    coverage: {
      exclude: [
        'src/config/*',
        'src/polyfills.ts',
        'src/**/*.d.ts',
        'src/index.tsx',
        'src/stubs/*',
        'src/electrical_testing/**', // TODO: Add tests for this directory and remove this exclude
      ],
    },
  },
});
