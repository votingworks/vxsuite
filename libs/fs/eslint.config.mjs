import { recommended } from 'eslint-plugin-vx';

export default [
  // Re-exports the napi-rs loader generated in build/.
  { ignores: ['index.js'] },
  ...recommended,
];
