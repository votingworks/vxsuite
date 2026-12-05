import { recommended } from 'eslint-plugin-vx';

export default [
  ...recommended,
  {
    files: ['test/*'],
    rules: {
      'vx/gts-jsdoc': 'off',
    },
  },
];
