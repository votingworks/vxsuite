import type { Linter, Rule } from 'eslint';
import rules from './rules/index.ts';
import buildTyped from './configs/typed.ts';

export interface VxPlugin {
  rules: Record<string, Rule.RuleModule>;
}

const plugin: VxPlugin = {
  rules,
};

const typed: Linter.Config[] = buildTyped(plugin);

export default plugin;
export { typed };
