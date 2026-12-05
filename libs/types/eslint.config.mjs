import { recommended } from 'eslint-plugin-vx';

export default [
  { ignores: ['*.js'] },
  ...recommended,
  {
    rules: {
      'vx/gts-jsdoc': 'off',
    },
  },
];
