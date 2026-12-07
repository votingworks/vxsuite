import type { Linter, Rule } from 'eslint';
import rules from './rules/index.ts';
import buildRecommended, {
  IDENTIFIER_ALLOWED_NAMES,
} from './configs/recommended.ts';
import buildReact from './configs/react.ts';

export interface VxPlugin {
  rules: Record<string, Rule.RuleModule>;
}

// The plugin object itself – consumers reference this in their flat configs.
const plugin: VxPlugin = {
  rules,
};

// Build the flat config arrays, passing the plugin so configs can register it.
const recommended: Linter.Config[] = buildRecommended(plugin);
const react: Linter.Config[] = buildReact(plugin);

export default plugin;
export { recommended, react, IDENTIFIER_ALLOWED_NAMES };
