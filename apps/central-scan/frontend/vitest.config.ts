import { join } from 'path';
import { defineConfig } from '../../../vitest.config.shared.mjs';

export default defineConfig({
  test: {
    environment: 'jsdom',
    mockReset: true,
    setupFiles: ['test/setup.ts'],
    coverage: {
      exclude: [
        'src/polyfills.ts',
        'src/**/*.d.ts',
        'src/index.tsx',
        '**/*.test.{ts,tsx}',
        'src/stubs/**',
      ],
    },
  },
});
