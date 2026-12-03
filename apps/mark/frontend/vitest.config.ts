import { defineConfig } from '../../../vitest.config.shared.mjs';

export default defineConfig({
  test: {
    environment: 'jsdom',
    mockReset: true,
    setupFiles: ['test/setup.ts'],
    coverage: {
      exclude: [
        'src/config/**',
        'src/stubs/**',
        'src/**/*.d.ts',
        'src/index.tsx',
        'src/contexts/ballot_context.ts',
        'src/polyfills.ts',
        // Hardware-test app code — not exercised by unit tests (only wired
        // up via index.tsx, which is itself excluded).
        'src/electrical_testing/**',
        '**/*.test.{ts,tsx}',
      ],
    },
  },
});
