import { defineConfig } from '../../../vitest.config.shared.mjs';

export default defineConfig({
  test: {
    environment: 'jsdom',
    mockReset: true,
    setupFiles: ['test/setup.ts'],
    coverage: {
      exclude: [
        'src/polyfills.ts',
        'src/config/**',
        'src/stubs/**',
        'src/**/*.d.ts',
        'src/index.tsx',
        'src/contexts/ballot_context.ts',
        '**/*.test.{ts,tsx}',
        'src/electrical_testing/**', // TODO: Add tests for this directory and remove this exclude
      ],
    },
  },
});
