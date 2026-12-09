import type { Linter } from 'eslint';
import tseslint from 'typescript-eslint';
import type { VxPlugin } from '../index.ts';

/**
 * Build the ESLint config for the rules that need the type checker, plus
 * `explicit-module-boundary-types`, whose oxlint port flags callbacks typed by
 * their context. Everything else is in the root `oxlint.config.mts`.
 */
export default function buildTyped(plugin: VxPlugin): Linter.Config[] {
  return [
    {
      ignores: [
        '**/build/**',
        '**/coverage/**',
        '**/*.d.ts',
        '**/*.config.{ts,mts}',
        '**/prodserver/**',
        '**/public/**',
        '**/.storybook/**',
        '**/stubs/**',
        'codemods/**',
        'script/**',
        'libs/coverage-check/fixtures/**',
        'libs/eslint-plugin-vx/tests/fixtures/**',
        'libs/fixtures/*.{csv,jpeg,json,jsonl,txt,zip}.ts',
      ],
    },
    {
      files: ['**/*.ts', '**/*.tsx'],
      plugins: {
        vx: plugin,
        '@typescript-eslint': tseslint.plugin as unknown as Record<
          string,
          unknown
        >,
      },
      languageOptions: {
        parser: tseslint.parser,
        parserOptions: {
          ecmaFeatures: { jsx: true },
          projectService: true,
        },
      },
      linterOptions: {
        reportUnusedDisableDirectives: 'error',
      },
      rules: {
        '@typescript-eslint/await-thenable': 'error',
        '@typescript-eslint/explicit-module-boundary-types': 'error',
        '@typescript-eslint/no-floating-promises': 'error',
        '@typescript-eslint/no-unnecessary-type-assertion': 'error',
        '@typescript-eslint/prefer-readonly': 'error',
        '@typescript-eslint/require-await': 'error',
        'vx/gts-no-foreach': 'error',
        'vx/gts-spread-like-types': 'error',
        'vx/no-assert-truthiness': 'error',
        'vx/no-floating-results': ['error', { ignoreVoid: true }],
        'vx/no-react-hook-mutation-dependency': 'error',
      },
    },
  ];
}
