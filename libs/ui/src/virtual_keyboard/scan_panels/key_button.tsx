import { forwardRef, type Ref } from 'react';
import { styled } from '../../styled.ts';
import { Button } from '../../button.tsx';
import { WithAltAudio } from '../../ui_strings/index.ts';
import { getBorderWidthRem, type Key } from '../common.ts';

const Wrapper = styled.div`
  display: flex;
  flex-direction: row;

  button {
    border-width: ${getBorderWidthRem}rem;
    font-weight: ${(p) => p.theme.sizes.fontWeight.semiBold};
    min-height: ${(p) => p.theme.sizes.minTouchAreaSizePx}px;
    min-width: ${(p) => p.theme.sizes.minTouchAreaSizePx}px;

    &:disabled {
      border-width: ${getBorderWidthRem}rem;
    }
  }
`;

export interface KeyButtonProps {
  keySpec: Key;
  onKeyPress: (key: string) => void;
  disabled: boolean;
  selectable: boolean;
}

/**
 * KeyButton is a visual representation of a single keyboard key.
 */
// eslint-disable-next-line react/display-name
export const KeyButton = forwardRef(
  (
    { keySpec, onKeyPress, disabled, selectable }: KeyButtonProps,
    ref: Ref<Button<string>>
  ): JSX.Element => {
    const {
      audioLanguageOverride,
      renderAudioString,
      value,
      renderLabel = () => value,
    } = keySpec;

    return (
      <Wrapper>
        {selectable ? (
          <Button
            ref={ref}
            key={value}
            value={value}
            onPress={onKeyPress}
            disabled={disabled}
          >
            <WithAltAudio
              audioLanguageOverride={audioLanguageOverride}
              audioText={renderAudioString()}
            >
              {renderLabel()}
            </WithAltAudio>
          </Button>
        ) : (
          renderLabel()
        )}
      </Wrapper>
    );
  }
);
