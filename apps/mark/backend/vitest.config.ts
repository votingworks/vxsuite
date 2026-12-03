import { defineConfig } from '../../../vitest.config.shared.mjs';

export default defineConfig({
  test: {
    setupFiles: ['test/set_env_vars.ts', 'test/setup.ts'],
    coverage: {
      exclude: [
        '**/*.d.ts',
        '**/node_modules/**',
        'src/index.ts',
        'src/types.ts',
        '**/*.test.ts',
        'test/**/*',
        'src/util/accessible_controller.ts',
        'src/util/mock_accessible_controller.ts',
        'src/util/mock_pat_input.ts',
        'src/barcodes/mock_client.ts',
        'src/electrical_testing/**',
      ],
    },
  },
});
