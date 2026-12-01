import styledDefault, {
  createGlobalStyle,
  css,
  keyframes,
  ServerStyleSheet,
  ThemeConsumer,
  ThemeContext,
  ThemeProvider,
  useTheme,
  type StyledInterface,
} from 'styled-components';

export type {
  CSSObject,
  DefaultTheme,
  FlattenSimpleInterpolation,
  StyledComponent,
  StyledInterface,
} from 'styled-components';

/**
 * styled-components v5 is CommonJS-only: Node's ESM interop puts the real
 * `styled` at `.default`, while Vite and Vitest hand it over directly.
 */
const styledModule = styledDefault as unknown as StyledInterface & {
  default?: StyledInterface;
};

/** `styled` from styled-components, with the package's other exports as members. */
export const styled = Object.assign(styledModule.default ?? styledModule, {
  createGlobalStyle,
  css,
  keyframes,
  ServerStyleSheet,
  ThemeConsumer,
  ThemeContext,
  ThemeProvider,
  useTheme,
});
