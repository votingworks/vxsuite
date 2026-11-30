import { recommended } from 'eslint-plugin-vx';

export default [
  ...recommended,
  {
    rules: {
      'vx/gts-jsdoc': 'off',
    },
  },
  {
    files: [
      'src/all_bubble_ballot_fixtures.ts',
      'src/ballot_fixtures.ts',
      'src/generate_fixtures.ts',
    ],
    rules: {
      'import/no-extraneous-dependencies': ['error', { devDependencies: true }],
    },
  },
];
