import { useRef } from 'react';
import { assertDefined } from '@votingworks/basics';
import { Column, EntityList } from '@votingworks/election-definition-ui';
import { ElectionStringKey, type LanguageCode } from '@votingworks/types';
import {
  Button,
  Caption,
  cssThemedScrollbars,
  Icons,
  RichText,
  sanitizeRichText,
  styled,
} from '@votingworks/ui';

export const Container = styled.div`
  border-top: ${(p) => p.theme.sizes.bordersRem.hairline}rem solid
    ${(p) => p.theme.colors.outline};
  display: flex;
  flex: 1;
  min-height: 0;
  overflow: hidden;
`;

export const ListColumn = styled(Column)`
  border-right: ${(p) => p.theme.sizes.bordersRem.hairline}rem solid
    ${(p) => p.theme.colors.outline};
  flex-shrink: 0;
  height: 100%;
  overflow: hidden;
  width: min(40%, 32rem);
`;

const SearchRow = styled.div`
  background: ${(p) => p.theme.colors.containerLow};
  border-bottom: ${(p) => p.theme.sizes.bordersRem.hairline}rem solid
    ${(p) => p.theme.colors.outline};
  padding: 0.5rem;
`;

const SearchField = styled.div`
  position: relative;
`;

const SearchIcon = styled.span`
  color: ${(p) => p.theme.colors.onBackgroundMuted};
  left: 0.75rem;
  pointer-events: none;
  position: absolute;
  top: 50%;
  transform: translateY(-50%);
`;

const SearchInput = styled.input`
  background: ${(p) => p.theme.colors.background};
  padding-left: 2.25rem;
  padding-right: 2.25rem;
  width: 100%;
`;

const ClearSearchButton = styled(Button)`
  padding: 0.5rem;
  position: absolute;
  right: 0.125rem;
  top: 50%;
  transform: translateY(-50%);
`;

export const StatusLine = styled.div`
  align-items: center;
  display: flex;
  gap: 0.5rem;
  min-width: 0;
`;

export const ListBox = styled(EntityList.Box)`
  flex: 1;
  height: auto;
  min-height: 0;
  padding-right: 0;
`;

export const ItemText = styled(Column)`
  flex: 1;
  min-width: 0;
`;

export const ItemLabel = styled(EntityList.Label)`
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
`;

export const DetailPanel = styled.div`
  flex-grow: 1;
  height: 100%;
  overflow-y: auto;
  padding: 1rem;
  display: flex;
  flex-direction: column;
  gap: 0.75rem;

  ${cssThemedScrollbars}
`;

export const DetailHeading = styled.h3`
  font-size: 1rem;
  font-weight: ${(p) => p.theme.sizes.fontWeight.semiBold};
  margin: 0 0 0.25rem;
`;

export const StringKey = styled(Caption)`
  display: block;
  font-family: monospace;
  overflow-wrap: anywhere;
`;

export const TextCardLabel = styled(Caption)`
  display: block;
  font-weight: ${(p) => p.theme.sizes.fontWeight.semiBold};
  margin-bottom: 0.5rem;
`;

const PlainText = styled.div`
  overflow-wrap: anywhere;
  white-space: pre-wrap;
`;

export function isRichText(stringKey: string): boolean {
  return stringKey.startsWith(`${ElectionStringKey.CONTEST_DESCRIPTION}:`);
}

export function plainText(stringKey: string, text: string): string {
  if (!isRichText(stringKey)) return text;
  return new DOMParser().parseFromString(sanitizeRichText(text), 'text/html')
    .body.textContent;
}

export function StringText({
  stringKey,
  text,
  lang,
}: {
  stringKey: string;
  text: string;
  lang?: LanguageCode;
}): JSX.Element {
  if (isRichText(stringKey)) {
    return (
      <RichText
        lang={lang}
        // oxlint-disable-next-line react/no-danger
        dangerouslySetInnerHTML={{ __html: sanitizeRichText(text) }}
      />
    );
  }
  return <PlainText lang={lang}>{text}</PlainText>;
}

export function StringSearch({
  value,
  onChange,
}: {
  value: string;
  onChange: (value: string) => void;
}): JSX.Element {
  const inputRef = useRef<HTMLInputElement>(null);
  return (
    <SearchRow>
      <SearchField>
        <SearchIcon>
          <Icons.Search />
        </SearchIcon>
        <SearchInput
          ref={inputRef}
          type="text"
          aria-label="Search strings"
          placeholder="Search…"
          value={value}
          onChange={(e) => onChange(e.target.value)}
        />
        {value && (
          <ClearSearchButton
            fill="transparent"
            icon="X"
            aria-label="Clear"
            onPress={() => {
              onChange('');
              assertDefined(inputRef.current).focus();
            }}
          />
        )}
      </SearchField>
    </SearchRow>
  );
}
