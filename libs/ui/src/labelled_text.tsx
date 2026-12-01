import type React from 'react';
import { styled } from './styled.ts';
import { Caption } from './typography.tsx';

/** Props for {@link LabelledText}. */
export interface LabelledTextProps {
  children: React.ReactNode;
  label: React.ReactNode;
  /** @default 'top' */
  labelPosition?: 'bottom' | 'top';
  style?: React.CSSProperties;
}

const StyledContainer = styled.span`
  display: inline-block;
`;

const StyledLabel = styled(Caption)`
  display: block;
  font-size: 0.75em;
`;

const StyledValue = styled.span`
  display: block;
  font-size: 1em;
`;

/**
 * Convenience component for rendering a label/value pair of text with less
 * spacing between them than regular lines of paragraph text.
 */
export function LabelledText(props: LabelledTextProps): JSX.Element {
  const { children, label, labelPosition = 'top', style } = props;

  const labelElement = label && <StyledLabel>{label}</StyledLabel>;

  return (
    <StyledContainer style={style}>
      {labelPosition === 'top' && labelElement}
      <StyledValue>{children}</StyledValue>
      {labelPosition === 'bottom' && labelElement}
    </StyledContainer>
  );
}
