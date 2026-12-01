import React from 'react';

import { useCurrentLanguage } from '../hooks/use_current_language.ts';
import { useAvailableLanguages } from '../hooks/use_available_languages.ts';
import { Button } from '../button.tsx';
import {
  appStrings,
  electionStrings,
  LanguageOverride,
  WithAltAudio,
} from '../ui_strings/index.ts';

export interface LanguageSettingsButtonProps {
  disabled?: boolean;
  onPress: () => void;
}

export function LanguageSettingsButton(
  props: LanguageSettingsButtonProps
): React.ReactNode {
  const { disabled, onPress } = props;
  const currentLanguageCode = useCurrentLanguage();
  const availableLanguages = useAvailableLanguages();

  if (availableLanguages.length < 2) {
    return null;
  }

  const otherLanguageCodes = availableLanguages.filter(
    (l) => l !== currentLanguageCode
  );

  const altAudioText = (
    <React.Fragment>
      <span>
        {appStrings.labelCurrentLanguage()}{' '}
        {electionStrings.ballotLanguage(currentLanguageCode)}
      </span>
      <span>{appStrings.instructionsLanguageSettingsButton()}</span>
      <span>
        {otherLanguageCodes.map((l) => (
          <LanguageOverride key={l} languageCode={l}>
            {appStrings.instructionsLanguageSettingsButton()}
          </LanguageOverride>
        ))}
      </span>
    </React.Fragment>
  );

  return (
    <Button disabled={disabled} icon="Globe" onPress={onPress}>
      <WithAltAudio audioText={altAudioText}>
        {electionStrings.ballotLanguage(currentLanguageCode)}
      </WithAltAudio>
    </Button>
  );
}
