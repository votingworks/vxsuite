import { defineConfig } from '../../../vitest.config.shared.mjs';

export default defineConfig({
  test: {
    setupFiles: ['test/set_env_vars.ts', 'test/setup.ts'],
    coverage: {
      exclude: [
        '**/*.d.ts',
        '**/node_modules/**',
        '**/*.test.ts',
        'src/index.ts',
        'src/types.ts',
        'test/**/*',
        'src/util/auth.ts',
        'src/custom-paper-handler/cli/state_machine_cli.ts',
        'src/electrical_testing/**', // TODO: Add tests for this directory and remove this exclude
      ],
    },
  },
});
