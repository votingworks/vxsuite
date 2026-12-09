import type { DummyRuleMap } from 'oxlint';
import globals from 'globals';

export { BASE_RULES } from './base_rules.ts';
export { REACT_RULES } from './react_rules.ts';
export { TYPESCRIPT_FILE_RULES } from './typescript_file_rules.ts';

/**
 * `vx` rules that need the TypeScript type checker, which oxlint JS plugins
 * can't reach yet. ESLint runs these; see `typedConfig`.
 */
export const TYPED_VX_RULES = [
  'gts-no-foreach',
  'gts-spread-like-types',
  'no-assert-truthiness',
  'no-floating-results',
  'no-react-hook-mutation-dependency',
] as const;

/** `vx` rules oxlint runs everywhere. */
export const VX_RULES: DummyRuleMap = {
  'vx/gts-array-type-style': 'error',
  'vx/gts-constants': 'error',
  'vx/gts-direct-module-export-access-only': 'error',
  'vx/gts-func-style': 'error',
  'vx/gts-jsdoc': 'error',
  'vx/gts-identifiers': 'error',
  'vx/gts-module-snake-case': 'error',
  'vx/gts-no-array-constructor': 'error',
  'vx/gts-no-const-enum': 'error',
  'vx/gts-no-default-exports': 'error',
  'vx/gts-no-for-in-loop': 'error',
  'vx/gts-no-private-fields': 'error',
  'vx/gts-no-public-class-fields': 'error',
  'vx/gts-no-public-modifier': 'error',
  'vx/gts-no-return-type-only-generics': 'error',
  'vx/gts-no-unnecessary-has-own-property-check': 'warn',
  'vx/gts-object-literal-types': 'error',
  // Parameter properties aren't erasable syntax, which blocks enabling
  // TypeScript's `erasableSyntaxOnly`.
  'vx/gts-parameter-properties': ['error', { useParameterProperties: 'never' }],
  'vx/gts-safe-number-parse': 'error',
  'vx/gts-type-parameters': 'error',
  'vx/gts-unicode-escapes': 'error',
  'vx/gts-use-optionals': 'error',
  'vx/no-array-sort-mutation': 'error',
  'vx/no-assert-result-predicates': 'error',
  'vx/no-import-workspace-subfolders': 'error',
  'vx/no-manual-sleep': 'error',
  'vx/no-shell-child-process': 'error',
};

/** `no-restricted-globals` for code that isn't browser code. */
export const NODE_RESTRICTED_GLOBALS: DummyRuleMap['no-restricted-globals'] = [
  'error',
  'Buffer',
  ...Object.keys(globals.browser)
    .filter((name) => !(name in globals.node))
    .map((name) => ({
      name,
      message: `'${name}' is a browser-only global; this package is not browser code.`,
    })),
];

/** `no-restricted-globals` for browser code. */
export const BROWSER_RESTRICTED_GLOBALS: DummyRuleMap['no-restricted-globals'] =
  ['error', 'Buffer', 'close', 'open', 'alert', 'confirm', 'prompt', 'print'];
