import { join } from 'node:path';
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
    // Ensure only one instance of each library is loaded by loading the TS
    // source code instead of the compiled JS via different symlinks.
    alias: [
      {
        find: '@votingworks/auth/java-card',
        replacement: join(__dirname, '../../../libs/auth/src/java_card.ts'),
      },
      {
        find: '@votingworks/auth',
        replacement: join(__dirname, '../../../libs/auth/src/index.ts'),
      },
      {
        find: '@votingworks/backend/test-utils',
        replacement: join(__dirname, '../../../libs/backend/src/test_utils.ts'),
      },
      {
        find: '@votingworks/backend/vitest-utils',
        replacement: join(
          __dirname,
          '../../../libs/backend/src/vitest/test_utils.ts'
        ),
      },
      {
        find: '@votingworks/backend',
        replacement: join(__dirname, '../../../libs/backend/src/index.ts'),
      },
      {
        find: '@votingworks/types',
        replacement: join(__dirname, '../../../libs/types/src/index.ts'),
      },
      {
        find: '@votingworks/ui',
        replacement: join(__dirname, '../../../libs/ui/src/index.ts'),
      },
    ],
  },
});
