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
        'src/util/debug.ts',
        'src/util/usb.ts',
        'src/globals.ts',
        '**/*.test.ts',
        'test/**/*',
      ],
    },
  },
});
