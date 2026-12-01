import React from 'react';
import type { DefaultTheme } from 'styled-components';
import type { SizeMode } from '@votingworks/types';
import { styled } from '../styled.ts';

import { Screen } from '../screen.tsx';
import { Button } from '../button.tsx';
import {
  AudioOnly,
  LanguageOverride,
  ReadOnLoad,
  appStrings,
  electionStrings,
} from '../ui_strings/index.ts';
import { useCurrentLanguage } from '../hooks/use_current_language.ts';
import { useAvailableLanguages } from '../hooks/use_available_languages.ts';
import { useLanguageControls } from '../hooks/use_language_controls.ts';
import { H2 } from '../typography.tsx';
import { RadioGroup } from '../radio_group.tsx';
import { DEFAULT_LANGUAGE_CODE } from '../ui_strings/language_context.tsx';
import { useScreenInfo } from '../hooks/use_screen_info.ts';
import { WithScrollButtons } from '../with_scroll_buttons.tsx';
import {
  PageNavigationButtonId,
  AssistiveTechInstructions,
} from '../accessible_controllers/index.ts';

export interface LanguageSettingsScreenProps {
  onDone: () => void;
}

const COMPACT_SIZE_MODES = new Set<SizeMode>(['touchExtraLarge']);

// @coverage-exclude: presentational
function getSpacingRem(p: { theme: DefaultTheme }) {
  return COMPACT_SIZE_MODES.has(p.theme.sizeMode) ? 0.3 : 0.5;
}

const Header = styled.div`
  padding: ${(p) => getSpacingRem(p)}rem;
`;

const RadioGroupContainer = styled.div`
  padding: ${(p) => getSpacingRem(p)}rem;
`;

const Buttons = styled.div`
  display: flex;
  gap: ${(p) => getSpacingRem(p)}rem;
  justify-content: end;
  padding: ${(p) => getSpacingRem(p)}rem;
`;

export function LanguageSettingsScreen(
  props: LanguageSettingsScreenProps
): JSX.Element {
  const { onDone } = props;

  const screenInfo = useScreenInfo();
  const currentLanguageCode = useCurrentLanguage();
  const availableLanguages = useAvailableLanguages();
  const { setLanguage } = useLanguageControls();

  function getOptionLabel(languageCode: string) {
    const selectedPrefix =
      languageCode === currentLanguageCode ? (
        <AudioOnly>{appStrings.labelSelected()} </AudioOnly>
      ) : null;

    return (
      <React.Fragment>
        {selectedPrefix}
        <LanguageOverride languageCode={languageCode}>
          {electionStrings.ballotLanguage(languageCode)}
        </LanguageOverride>
      </React.Fragment>
    );
  }

  const orderedLanguageCodes: string[] = [
    DEFAULT_LANGUAGE_CODE,
    // TODO(kofi); We'll likely want a way for election officials to specify an
    // ordering for the other languages.
    ...availableLanguages.filter((l) => l !== DEFAULT_LANGUAGE_CODE),
  ];

  return (
    <Screen>
      <Header>
        <ReadOnLoad>
          <H2 as="h1">{appStrings.titleLanguageSettingsScreen()}</H2>
          <AudioOnly>
            <AssistiveTechInstructions
              controllerString={appStrings.instructionsLanguageSettingsScreen()}
              patDeviceString={appStrings.instructionsLanguageSettingsScreenPatDevice()}
            />
          </AudioOnly>
        </ReadOnLoad>
      </Header>
      <WithScrollButtons noPadding>
        <RadioGroupContainer>
          <RadioGroup
            hideLabel
            label="Available Languages"
            numColumns={
              // @coverage-exclude: presentational
              screenInfo.isPortrait ? 1 : 2
            }
            onChange={setLanguage}
            options={orderedLanguageCodes.map((languageCode) => ({
              label: getOptionLabel(languageCode),
              value: languageCode,
            }))}
            value={currentLanguageCode}
          />
        </RadioGroupContainer>
      </WithScrollButtons>
      <Buttons>
        <Button
          icon="Done"
          id={PageNavigationButtonId.NEXT}
          onPress={onDone}
          variant="primary"
        >
          {appStrings.buttonDone()}
        </Button>
      </Buttons>
    </Screen>
  );
}
