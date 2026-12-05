import { defineConfig } from 'oxlint';
import { AST_NODE_TYPES } from '@typescript-eslint/utils';
import {
  BASE_RULES,
  BROWSER_RESTRICTED_GLOBALS,
  NODE_RESTRICTED_GLOBALS,
  REACT_RULES,
  TYPESCRIPT_FILE_RULES,
  VX_RULES,
} from './libs/eslint-plugin-vx/src/oxlint/index.ts';

const REACT_PACKAGES = [
  'apps/admin/frontend',
  'apps/central-scan/frontend',
  'apps/hub/frontend',
  'apps/mark-scan/frontend',
  'apps/mark/frontend',
  'apps/pollbook/frontend',
  'apps/print/frontend',
  'apps/scan/frontend',
  'libs/bmd-ballot-fixtures',
  'libs/dev-dock/frontend',
  'libs/election-definition-ui',
  'libs/mark-flow-ui',
  'libs/ui',
];

const VITE_PACKAGES = REACT_PACKAGES.filter(
  (pkg) => pkg !== 'libs/dev-dock/frontend'
);

/** Packages that require JSDoc on exports. */
const JSDOC_PACKAGES = [
  'apps/*/integration-testing',
  'libs/auth',
  'libs/backend',
  'libs/ballot-encoder',
  'libs/basics',
  'libs/cdf-schema-builder',
  'libs/coverage-check',
  'libs/db',
  'libs/deskpro-scanner',
  'libs/fixture-generators',
  'libs/fs',
  'libs/grout',
  'libs/image-utils',
  'libs/message-coder',
  'libs/monorepo-utils',
  'libs/networking',
  'libs/pdi-scanner',
  'libs/tsx-hook',
];

const IDENTIFIER_ALLOWED_NAMES = [
  '/CVR.*/',
  '/buildCVR.*/',
  '/.*(X|Y)Offset/',
  'toJSON',
  'baseURL',
  'HStack',
  'VStack',
  'setXScaleValue',
  'setYScaleValue',
  '$schema',
  '$id',
  '$ref',
];

const DEV_DEPENDENCY_FILES = [
  '**/*.test.ts',
  '**/*.test.tsx',
  '**/test/**',
  '**/benchmarks/**',
  '**/*.stories.ts',
  '**/*.stories.tsx',
  '**/test_utils.ts',
  '**/test_utils.tsx',
  '**/vitest_setup.ts',
  '**/*.bench.ts',
  '**/scripts/**',
  // eslint-plugin-import resolves these against the cwd, so make them absolute.
  ...[
    'apps/*/integration-testing/**',
    'libs/eslint-plugin-vx/tests/**',
    'libs/hmpb/src/all_bubble_ballot_fixtures.ts',
    'libs/hmpb/src/ballot_fixtures.ts',
    'libs/hmpb/src/generate_fixtures.ts',
    'libs/test-utils/src/expect.ts',
    'libs/ui/src/themes/render_with_themes.tsx',
    'libs/usb-drive/src/mocks/memory_usb_drive.ts',
  ].map((pattern) => `${import.meta.dirname}/${pattern}`),
];

export default defineConfig({
  plugins: ['typescript', 'import', 'unicorn', 'react', 'jsx-a11y', 'vitest'],
  categories: { correctness: 'off' },
  jsPlugins: [
    { name: 'vx', specifier: './libs/eslint-plugin-vx/src/plugin.ts' },
    { name: 'import-js', specifier: 'eslint-plugin-import' },
    { name: 'storybook', specifier: 'eslint-plugin-storybook' },
  ],
  options: {
    reportUnusedDisableDirectives: 'error',
    // `eslint-disable` comments are for the rules ESLint still runs.
    respectEslintDisableDirectives: false,
  },
  env: { builtin: true, es2024: true, node: true },
  settings: {
    react: { version: '18.3.1' },
  },
  ignorePatterns: [
    'codemods/',
    'script/',
    'vitest.config.shared.mts',
    'build/',
    'coverage/',
    '**/*.d.ts',
    '**/*.config.{ts,mts,js,mjs}',
    '!**/playwright.config.ts',
    '.lintstagedrc*',
    '.stylelintrc*',
    ...VITE_PACKAGES.flatMap((pkg) => [
      `${pkg}/prodserver/`,
      `${pkg}/public/`,
      `${pkg}/src/**/*.js`,
      `${pkg}/config/`,
      `${pkg}/scripts/**/*.js`,
    ]),
    'apps/central-scan/frontend/types/',
    'apps/{mark,mark-scan}/frontend/codemods/',
    'apps/{mark,mark-scan}/frontend/script/**/*.js',
    'apps/*/integration-testing/{tests-examples,prodserver}/',
    'apps/*/integration-testing/src/**/*.js',
    'apps/*/backend/public/vendor/',
    'apps/{pollbook,print}/backend/scripts/',
    'libs/ui/.storybook/',
    'libs/ui/.storybook-static/',
    'libs/{auth,grout,types}/*.js',
    'libs/{ballot-interpreter,fs,logging-utils}/index.js',
    'libs/coverage-check/fixtures/',
    'libs/coverage-check/*.cjs',
    'libs/{db,fixture-generators,image-utils}/bin/',
    'libs/eslint-plugin-vx/tests/fixtures/',
    'libs/fixtures/*.{csv,jpeg,json,jsonl,txt,zip}.ts',
  ],
  rules: {
    ...BASE_RULES,
    ...VX_RULES,
    'import/no-cycle': 'error',
    'import-js/no-extraneous-dependencies': [
      'error',
      { devDependencies: DEV_DEPENDENCY_FILES },
    ],
    'no-bitwise': 'off',
    'no-inner-declarations': [
      'error',
      'functions',
      { blockScopedFunctions: 'allow' },
    ],
    'no-restricted-globals': NODE_RESTRICTED_GLOBALS,
    'unicorn/prefer-node-protocol': 'error',
    'vx/gts-identifiers': ['error', { allowedNames: IDENTIFIER_ALLOWED_NAMES }],
    'vx/gts-jsdoc': 'off',
  },
  overrides: [
    {
      files: ['**/*.{ts,tsx,mts,cts}'],
      rules: TYPESCRIPT_FILE_RULES,
    },
    {
      files: JSDOC_PACKAGES.map((pkg) => `${pkg}/**`),
      rules: { 'vx/gts-jsdoc': 'error' },
    },
    {
      files: ['apps/admin/backend/**'],
      rules: { 'vx/gts-jsdoc': 'error' },
    },
    {
      files: ['apps/admin/backend/test/*'],
      rules: { 'vx/gts-jsdoc': 'off' },
    },
    {
      files: REACT_PACKAGES.map((pkg) => `${pkg}/**`),
      env: { browser: true },
      rules: {
        ...REACT_RULES,
        'no-restricted-globals': BROWSER_RESTRICTED_GLOBALS,
      },
    },
    {
      files: ['apps/{admin,central-scan}/frontend/**'],
      rules: {
        // Polling must go through usePollingQuery so that any number of
        // components can subscribe to a polled query without multiplying the
        // request rate.
        'vx/no-refetch-interval': 'error',
      },
    },
    {
      files: ['**/scripts/**'],
      rules: { 'no-console': 'off' },
    },
    {
      files: ['**/*.test.ts', '**/*.test.tsx'],
      rules: {
        'no-loop-func': 'off',
        'typescript/no-non-null-assertion': 'off',
        'vitest/no-commented-out-tests': 'error',
        'vitest/no-identical-title': 'error',
        'vitest/no-import-node-test': 'error',
        'vitest/require-local-test-context-for-concurrent-snapshots': 'error',
        'vitest/valid-describe-callback': 'error',
        'vitest/valid-expect': ['error', { maxArgs: 2 }],
        'vitest/valid-title': 'error',
        'vitest/no-focused-tests': 'error',
        'vx/gts-direct-module-export-access-only': 'off',
        'vx/no-expect-to-be': 'error',
      },
    },
    {
      // vitest setup files run before the test file, so anything they import at
      // module scope is instantiated before any `vi.mock` is registered.
      files: [
        '**/test/setup.ts',
        '**/tests/setup.ts',
        '**/test/set_env_vars.ts',
      ],
      rules: {
        'vx/no-esm-workspace-import-in-test-setup': [
          'error',
          {
            allow: [
              '@votingworks/printing/vitest-setup',
              '@votingworks/image-utils/vitest-setup',
              '@votingworks/fixtures/vitest-setup',
              '@votingworks/fixtures/tmpdir',
              '@votingworks/election-definition-ui/vitest-setup',
              '@votingworks/test-utils/id-factory',
              '@votingworks/test-utils/vitest-setup',
            ],
          },
        ],
      },
    },
    {
      files: ['**/*.stories.{ts,tsx}'],
      rules: {
        'react/rules-of-hooks': 'off',
        'vx/gts-no-default-exports': 'off',
        'storybook/await-interactions': 'error',
        'storybook/context-in-play-function': 'error',
        'storybook/default-exports': 'error',
        'storybook/hierarchy-separator': 'warn',
        'storybook/no-redundant-story-name': 'warn',
        'storybook/no-renderer-packages': 'error',
        'storybook/prefer-pascal-case': 'warn',
        'storybook/story-exports': 'error',
        'storybook/use-storybook-expect': 'error',
        'storybook/use-storybook-testing-library': 'error',
      },
    },
    {
      files: ['**/playwright.config.ts'],
      rules: { 'vx/gts-no-default-exports': 'off' },
    },
    {
      files: ['apps/hub/backend/migrations/**'],
      rules: { 'vx/gts-module-snake-case': 'off' },
    },
    {
      files: ['libs/basics/**'],
      rules: { 'vx/no-assert-result-predicates': 'off' },
    },
    {
      files: ['libs/eslint-plugin-vx/**'],
      rules: {
        'vx/gts-identifiers': [
          'error',
          {
            allowedNames: [
              ...IDENTIFIER_ALLOWED_NAMES,
              ...Object.keys(AST_NODE_TYPES),
            ],
          },
        ],
        'vx/gts-no-default-exports': 'off',
      },
    },
    {
      // Rule option names come from upstream plugins.
      files: ['libs/eslint-plugin-vx/src/oxlint/*_rules.ts'],
      rules: { 'vx/gts-identifiers': 'off' },
    },
    {
      files: ['libs/ui/src/**/*.{ts,tsx}'],
      rules: {
        'no-restricted-imports': [
          'error',
          {
            patterns: [
              {
                regex: '(^|/)(test_utils|render_with_themes)\\.js$',
                message: 'Test helpers belong in `@votingworks/ui/test-utils`.',
              },
            ],
          },
        ],
      },
    },
    {
      files: [
        'libs/ui/src/**/*.{test,stories}.{ts,tsx}',
        'libs/ui/src/**/test_utils.{ts,tsx}',
        'libs/ui/src/themes/render_with_themes.tsx',
      ],
      rules: { 'no-restricted-imports': 'off' },
    },
  ],
});
