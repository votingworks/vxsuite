import { expect, test } from 'vitest';
import type { DefaultTheme } from 'styled-components';
import { render } from '../../test/react_testing_library.tsx';
import { useCurrentTheme } from './use_current_theme.tsx';

test('useCurrentTheme', () => {
  let currentTheme: DefaultTheme | null = null;

  function TestComponent(): JSX.Element {
    currentTheme = useCurrentTheme();

    return <div>foo</div>;
  }

  render(<TestComponent />, {
    vxTheme: { colorMode: 'contrastLow', sizeMode: 'touchExtraLarge' },
  });

  expect(currentTheme).toEqual(
    expect.objectContaining({
      colorMode: 'contrastLow',
      sizeMode: 'touchExtraLarge',
    })
  );
});
