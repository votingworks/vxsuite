import React from 'react';
import { Button } from '../button.tsx';
import { P } from '../typography.tsx';
import { useAudioControls } from '../hooks/use_audio_controls.ts';
import { Icons } from '../icons.tsx';
import { appStrings } from './app_strings.tsx';
import { WithAltAudio } from './with_alt_audio.tsx';
import { useAudioEnabledByUser } from '../hooks/use_audio_enabled_by_user.ts';
import { useHeadphonesPluggedIn } from '../hooks/use_headphones_plugged_in.ts';

export function ToggleAudioButton(): React.ReactNode {
  const isAudioEnabled = useAudioEnabledByUser();
  const headphonesPluggedIn = useHeadphonesPluggedIn();
  const audioControls = useAudioControls();

  const statusText = isAudioEnabled ? (
    <React.Fragment>
      <Icons.SoundOn /> {appStrings.noteVoterSettingsAudioUnmuted()}
    </React.Fragment>
  ) : (
    <React.Fragment>
      <Icons.SoundOff /> {appStrings.noteVoterSettingsAudioMuted()}
    </React.Fragment>
  );

  return (
    <div>
      <P weight="bold">{statusText}</P>
      <Button
        disabled={!headphonesPluggedIn}
        onPress={audioControls.toggleEnabledByUser}
      >
        <WithAltAudio
          audioText={
            <React.Fragment>
              {statusText} {appStrings.instructionsAudioMuteButton()}
            </React.Fragment>
          }
        >
          {headphonesPluggedIn
            ? isAudioEnabled
              ? appStrings.buttonAudioMute()
              : appStrings.buttonAudioUnmute()
            : appStrings.noteVoterSettingsAudioNoHeadphones()}
        </WithAltAudio>
      </Button>
    </div>
  );
}
