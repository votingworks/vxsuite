import React from 'react';

import type { UiStringsReactQueryApi } from '../hooks/ui_strings_api.ts';
import { FrontendLanguageContextProvider } from './language_context.tsx';
import { UiStringsAudioContextProvider } from './audio_context.tsx';
import { UiStringScreenReader } from './ui_string_screen_reader.tsx';
import { KeyboardShortcutHandlers } from './keyboard_shortcut_handlers.tsx';

export interface UiStringsContextProviderProps {
  api: UiStringsReactQueryApi;
  children: React.ReactNode;
  disabled?: boolean;
  noAudio?: boolean;
}

export function UiStringsContextProvider(
  props: UiStringsContextProviderProps
): React.ReactNode {
  const { api, children, disabled, noAudio } = props;

  if (disabled) {
    return children;
  }

  const content = (
    <React.Fragment>
      <KeyboardShortcutHandlers />
      {children}
    </React.Fragment>
  );

  return (
    <FrontendLanguageContextProvider api={api}>
      {noAudio ? (
        content
      ) : (
        <UiStringsAudioContextProvider api={api}>
          <UiStringScreenReader>{content}</UiStringScreenReader>
        </UiStringsAudioContextProvider>
      )}
    </FrontendLanguageContextProvider>
  );
}
