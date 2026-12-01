import { expect, test, vi } from 'vitest';
import { userEvent } from '@testing-library/user-event';
import { render, screen, within } from '../../test/react_testing_library.tsx';
import { TabBar } from './tab_bar.tsx';
import type { SettingsPaneId } from './types.ts';

test('renders all available voter settings tabs', () => {
  render(<TabBar activePaneId="voterSettingsSize" onChange={vi.fn()} />);

  const tabList = screen.getByRole('tablist', { name: 'Settings' });
  within(tabList).getByRole('tab', { name: 'Color', selected: false });
  within(tabList).getByRole('tab', { name: 'Text Size', selected: true });
});

test('fires change event with settings pane id', async () => {
  const onChange = vi.fn();
  render(
    <TabBar
      activePaneId="voterSettingsSize"
      onChange={onChange}
      allowAudioVideoOnlyToggles
    />
  );

  expect(onChange).not.toHaveBeenCalled();

  await userEvent.click(
    screen.getByRole('tab', { name: 'Color', selected: false })
  );

  expect(onChange).toHaveBeenCalledWith<[SettingsPaneId]>('voterSettingsColor');

  await userEvent.click(
    screen.getByRole('tab', { name: 'Audio', selected: false })
  );

  expect(onChange).toHaveBeenCalledWith<[SettingsPaneId]>('voterSettingsAudio');
});
