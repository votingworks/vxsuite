import { type Ref, forwardRef, type ReactNode } from 'react';
import { styled } from '../../styled.ts';
import { TextOnly } from '../../ui_strings/index.ts';
import type { Key } from '../common.ts';
import { KeyGroupAudioLabel } from './key_group_audio_label.tsx';

const RowButton = styled.button`
  margin-bottom: ${(p) => p.theme.sizes.minTouchAreaSeparationPx}px;
  flex-basis: 100%;
`;

const RowDisplay = styled.div`
  display: flex;
  gap: ${(p) => p.theme.sizes.minTouchAreaSeparationPx}px;
  margin-bottom: ${(p) => p.theme.sizes.minTouchAreaSeparationPx}px;
  flex-grow: 1;
`;

interface ScanPanelRowProps {
  children?: ReactNode;
  keys: Key[];
  onSelect?: () => void;
  selectable: boolean;
  selected: boolean;
}

// oxlint-disable-next-line react/display-name
export const ScanPanelRow = forwardRef(
  (
    {
      children,
      keys,
      // @coverage-defer
      onSelect = () => {},
      selectable,
      selected,
    }: ScanPanelRowProps,
    ref: Ref<HTMLButtonElement>
  ): JSX.Element =>
    selected ? (
      <RowDisplay>{children}</RowDisplay>
    ) : (
      <RowButton onClick={onSelect} disabled={!selectable} ref={ref}>
        <TextOnly>{children}</TextOnly>
        <KeyGroupAudioLabel keys={keys} />
      </RowButton>
    )
);
