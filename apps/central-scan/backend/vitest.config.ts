import { defineConfig } from '../../../vitest.config.shared.mjs';

export default defineConfig({
  test: {
    setupFiles: ['test/set_env_vars.ts', 'test/setup.ts'],
    coverage: {
      exclude: [
        '**/node_modules/**',
        '**/*.d.ts',
        'src/index.ts',
        'src/types.ts',
        // Dev-only CLI entry points for the `scripts/` launchers.
        'src/scripts/**',
        '**/*.test.ts',
        'test/**/*',
      ],
    },
  },
});
