import { defineConfig } from '../../vitest.config.shared.mjs';

export default defineConfig({
  test: {
    coverage: {
      // Runs in the child Node processes spawned by `register.test.ts`.
      exclude: ['src/register.ts'],
    },
  },
});
