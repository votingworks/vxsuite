// @ts-ignore
import { defineConfig } from '../../../../vitest.config.shared.mjs';

export default defineConfig({
  test: {
    include: ['**/*.bench.ts'],
    setupFiles: ['../test/set_env_vars.ts'],
    maxConcurrency: 1,
    fileParallelism: false,
    // Run all bench files in one worker so they share the seeded store cache
    // (and RESET_CACHED_STORE resets it once, not once per file)
    isolate: false,
    testTimeout: 60 * 60_000,
    hookTimeout: 60 * 60_000,
  },
});
