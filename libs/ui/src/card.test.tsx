import { expect, test } from 'vitest';
import { render, screen } from '../test/react_testing_library.tsx';

import { Card } from './card.tsx';
import { makeTheme } from './themes/make_theme.ts';
import { P } from './typography.tsx';

test('renders without footer', () => {
  render(
    <Card>
      <P>Card content</P>
    </Card>
  );

  expect(screen.getByText('Card content')).toBeDefined();
});

test('renders with footer', () => {
  render(
    <Card footer="Footer content">
      <P>Card content</P>
    </Card>
  );

  expect(screen.getByText('Card content')).toBeDefined();
  expect(screen.getByText('Footer content')).toBeDefined();
});

test('renders with desktop theme and color', () => {
  const theme = makeTheme({ colorMode: 'desktop', sizeMode: 'desktop' });
  render(
    <Card color="primary">
      <P>Card content</P>
    </Card>,
    { vxTheme: theme }
  );
  const cardContents = screen.getByText('Card content');
  expect(cardContents.parentElement).toHaveStyleRule('padding', '1rem');
  expect(cardContents.parentElement?.parentElement).toHaveStyleRule(
    'background-color',
    theme.colors.primaryContainer
  );
});
