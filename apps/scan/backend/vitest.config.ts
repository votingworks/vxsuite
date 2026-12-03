import { defineConfig } from '../../../vitest.config.shared.mjs';

export default defineConfig({
  test: {
    setupFiles: ['test/set_env_vars.ts', 'test/setup.ts'],
    coverage: {
      exclude: [
        '**/node_modules/**',
        '**/*.test.ts',
        'test/**/*',
        '**/*.d.ts',
        '**/types.ts',
        'src/**/index.ts',
        // Dev-only CLI entry points for the `scripts/` launchers.
        'src/scripts/**',
        'src/electrical_testing/**', // TODO: Add tests for this directory and remove this exclude
      ],
    },
  },
});
