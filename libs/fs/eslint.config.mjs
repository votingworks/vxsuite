import { recommended } from 'eslint-plugin-vx';

export default [
  // napi-rs generates index.d.ts and the loader that index.js re-exports from build/.
  { ignores: ['index.js', 'index.d.ts'] },
  ...recommended,
];
