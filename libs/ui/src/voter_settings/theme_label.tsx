import type React from 'react';
import type { ColorMode, SizeMode } from '@votingworks/types';
import { styled } from '../styled.ts';

import { ThemePreview } from './theme_preview.tsx';
import { Font } from '../typography.tsx';

/** Props for {@link ThemeLabel}. */
export interface ThemeLabelProps {
  children: React.ReactNode;
  colorMode?: ColorMode;
  sizeMode?: SizeMode;
}

const Container = styled.span`
  align-items: center;
  display: flex;
  gap: 0.25rem;
`;

const LabelText = styled(Font)`
  display: block;
  flex-grow: 1;
`;

/**
 * Renders the given label text alongside a small preview window for the given
 * theme parameters, which default to the currently active theme parameters, if
 * unspecified.
 */
export function ThemeLabel(props: ThemeLabelProps): JSX.Element {
  const { children, colorMode, sizeMode } = props;

  return (
    <Container>
      <ThemePreview colorMode={colorMode} sizeMode={sizeMode} />
      <LabelText weight="semiBold">{children}</LabelText>
    </Container>
  );
}
