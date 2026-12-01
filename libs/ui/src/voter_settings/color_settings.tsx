import React from 'react';
import type { TouchColorMode } from '@votingworks/types';
import { ThemeConsumer } from 'styled-components';
import { SettingsPane } from './settings_pane.tsx';
import { RadioGroup } from '../radio_group.tsx';
import { VoterSettingsManagerContext } from '../voter_settings_manager_context.tsx';
import { ThemeLabel } from './theme_label.tsx';
import { useScreenInfo } from '../hooks/use_screen_info.ts';
import { appStrings } from '../ui_strings/index.ts';

export interface ColorSettingsProps {
  /** @default ['contrastLow', 'contrastMedium', 'contrastHighLight', 'contrastHighDark'] */
  colorModes?: TouchColorMode[];
}

const DEFAULT_COLOR_MODES: TouchColorMode[] = [
  'contrastHighDark',
  'contrastLow',
  'contrastMedium',
  'contrastHighLight',
];

const ORDERED_COLOR_MODE_LABELS: Record<TouchColorMode, JSX.Element> = {
  contrastHighDark: appStrings.labelThemesContrastHighDark(),
  contrastLow: appStrings.labelThemesContrastLow(),
  contrastMedium: appStrings.labelThemesContrastMedium(),
  contrastHighLight: appStrings.labelThemesContrastHighLight(),
};

export function ColorSettings(props: ColorSettingsProps): JSX.Element {
  const { colorModes = DEFAULT_COLOR_MODES } = props;
  const enabledColorModes = new Set(colorModes);

  const screenInfo = useScreenInfo();

  const { setColorMode } = React.useContext(VoterSettingsManagerContext);

  const orderedColorModes = (
    Object.keys(ORDERED_COLOR_MODE_LABELS) as TouchColorMode[]
  ).filter((m) => enabledColorModes.has(m));

  // @coverage-exclude
  const numColumns = screenInfo.isPortrait ? 1 : 2;

  return (
    <ThemeConsumer>
      {(currentTheme) => (
        <SettingsPane id="voterSettingsColor">
          <RadioGroup
            hideLabel
            label="Color Contrast Settings"
            numColumns={numColumns}
            onChange={setColorMode}
            options={orderedColorModes.map((mode) => ({
              value: mode,
              label: (
                <ThemeLabel colorMode={mode}>
                  {ORDERED_COLOR_MODE_LABELS[mode]}
                </ThemeLabel>
              ),
            }))}
            value={currentTheme.colorMode}
          />
        </SettingsPane>
      )}
    </ThemeConsumer>
  );
}
