import { defineConfig } from '../../vitest.config.shared.mjs';

export default defineConfig({
  test: {
    include: ['tests/**/*.test.ts'],
    setupFiles: ['tests/setup.ts'],
    coverage: {
      include: ['src/rules/*.ts'],
      exclude: [
        'src/rules/index.ts',
        'src/index.ts',
        'src/configs/*.ts',
        'src/oxlint/*.ts',
        'src/util/index.ts',
      ],
    },
  },
});
