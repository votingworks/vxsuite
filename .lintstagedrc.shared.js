// @ts-check

const OXFMT = 'oxfmt --no-error-on-unmatched-pattern --write';

// Patterns run concurrently, so each file matches exactly one of them and
// its commands (which run in order) end with the formatter.
const base = {
  '*.+(cjs|mjs|css|graphql|less|md|mdx|sass|scss|yaml|yml)': [OXFMT],
  '!(package).json': [OXFMT],
  'package.json': ['sort-package-json', OXFMT],
  '*.+(js|jsx|ts|tsx|mts|cts)': [
    'oxlint --fix --quiet --no-error-on-unmatched-pattern',
    'eslint --cache --quiet --no-warn-ignored --fix',
    OXFMT,
  ],
  // skip_children keeps rustfmt from recursively formatting a staged file's
  // out-of-line child modules, which may not be staged. The parser edition
  // comes from the root rustfmt.toml.
  '*.rs': ['rustfmt --config skip_children=true'],
};

const frontend = {
  ...base,
  '*.+(js|jsx|ts|tsx|mts|cts)': [
    'stylelint --quiet --fix',
    'oxlint --fix --quiet --no-error-on-unmatched-pattern',
    'eslint --cache --quiet --no-warn-ignored --fix',
    OXFMT,
  ],
};

module.exports = {
  base,
  frontend,
};
