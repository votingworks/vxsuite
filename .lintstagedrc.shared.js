// @ts-check

const base = {
  '*.+(js|cjs|mjs|jsx|ts|tsx|css|graphql|json|less|md|mdx|sass|scss|yaml|yml)':
    ['oxfmt --no-error-on-unmatched-pattern --write'],
  '*.+(js|jsx|ts|tsx)': [
    'oxlint --fix --quiet --no-error-on-unmatched-pattern',
    'eslint --cache --quiet --no-warn-ignored --fix',
  ],
  // skip_children keeps rustfmt from recursively formatting a staged file's
  // out-of-line child modules, which may not be staged. The parser edition
  // comes from the root rustfmt.toml.
  '*.rs': ['rustfmt --config skip_children=true'],
  'package.json': ['sort-package-json'],
};

const frontend = {
  ...base,
  '*.+(js|jsx|ts|tsx)': [
    'stylelint --quiet --fix',
    'oxlint --fix --quiet --no-error-on-unmatched-pattern',
    'eslint --cache --quiet --no-warn-ignored --fix',
  ],
};

module.exports = {
  base,
  frontend,
};
