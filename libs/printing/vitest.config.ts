import { defineConfig } from '../../vitest.config.shared.mjs';

export default defineConfig({
  test: {
    setupFiles: ['test/setup.ts'],
    coverage: {
      // Dev-only CLI
      exclude: ['src/printer/cli.ts', 'src/scripts/**'],
    },
  },
});
