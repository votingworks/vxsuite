import type { ChangeEvent, FormEvent, MouseEvent, RefObject } from 'react';
import { styled } from './styled.ts';
import { LabelButton, type ButtonProps } from './button.tsx';

const LabelButtonContainer = styled(LabelButton)`
  position: relative;

  &:focus-within {
    outline: var(--focus-outline);
  }
`;

const HiddenFileInput = styled.input`
  position: absolute;
  opacity: 0;
  z-index: -1;
  top: 0;
  left: 0;
  width: 0;
  height: 0;
  cursor: pointer;

  &[disabled] {
    cursor: not-allowed;
  }
`;

export interface FileInputButtonProps {
  accept?: string;
  buttonProps?: Omit<ButtonProps, 'onPress'>;
  disabled?: boolean;
  ariaDisabled?: boolean;
  'aria-describedby'?: string;
  required?: boolean;
  name?: string;
  multiple?: boolean;
  children: React.ReactNode;
  onChange: (event: ChangeEvent<HTMLInputElement>) => void;
  onClick?: (event: MouseEvent<HTMLInputElement>) => void;
  innerRef?: RefObject<HTMLInputElement>;
}

export function FileInputButton({
  accept = '*/*',
  buttonProps,
  children,
  disabled,
  ariaDisabled,
  onChange,
  onClick,
  innerRef,
  ...rest
}: FileInputButtonProps): JSX.Element {
  function onBlur(event: FormEvent<HTMLInputElement>) {
    const input = event.currentTarget;
    input?.blur();
  }
  return (
    <LabelButtonContainer {...buttonProps} disabled={disabled || ariaDisabled}>
      <HiddenFileInput
        {...rest}
        accept={accept}
        disabled={disabled}
        aria-disabled={ariaDisabled || undefined}
        onBlur={onBlur}
        onClick={(event) => {
          if (ariaDisabled) {
            event.preventDefault();
            return;
          }
          onClick?.(event);
        }}
        onChange={(event) => {
          onChange(event);
          // Reset the input value to allow re-selecting the same file
          // eslint-disable-next-line no-param-reassign
          event.currentTarget.value = '';
        }}
        ref={innerRef}
        type="file"
      />
      {children}
    </LabelButtonContainer>
  );
}
