// ESLint runs only the rules that need the type checker; oxlint runs the rest
// (see oxlint.config.mts).
export { typed as default } from './libs/eslint-plugin-vx/src/index.ts';
