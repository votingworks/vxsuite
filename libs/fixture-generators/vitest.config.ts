import { defineConfig } from '../../vitest.config.shared.mjs';

export default defineConfig({
  test: {
    setupFiles: ['test/setup.ts'],
    coverage: {
      exclude: [
        '**/index.ts',
        'src/generate-election/**',
        'src/generate-election-package/**',
        '**/*.test.ts',
      ],
    },
  },
});
