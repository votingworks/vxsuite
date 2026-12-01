import {
  afterEach,
  beforeEach,
  expect,
  type MockInstance,
  test,
  vi,
} from 'vitest';
import { userEvent } from '@testing-library/user-event';
import type { VxRenderResult } from '@votingworks/ui/test-utils';
import {
  fireEvent,
  render,
  screen,
} from '../../../test/react_testing_library.tsx';
import {
  type ApiMock,
  createApiMock,
  provideApi,
} from '../../../test/helpers/mock_api_client.tsx';
import { HeadphoneInputDiagnosticScreen } from './headphone_input_diagnostic_screen.tsx';

let apiMock: ApiMock;
let onClose: () => void;

function renderScreen(): {
  rendered: VxRenderResult;
  audioElement: HTMLAudioElement;
  playSpy: MockInstance;
} {
  const rendered = render(
    provideApi(apiMock, <HeadphoneInputDiagnosticScreen onClose={onClose} />)
  );

  const audioElement: HTMLAudioElement = screen.getByTestId(
    'headphone-diagnostic-audio'
  );

  function mockPlay(this: HTMLAudioElement) {
    this.dispatchEvent(new Event('play'));
    return Promise.resolve();
  }

  const playSpy = vi.spyOn(audioElement, 'play').mockImplementation(mockPlay);

  return { rendered, audioElement, playSpy };
}

beforeEach(() => {
  onClose = vi.fn();
  vi.useFakeTimers({
    shouldAdvanceTime: true,
    now: new Date('2022-03-23T11:23:00.000'),
  });
  apiMock = createApiMock();
});

afterEach(() => {
  apiMock.mockApiClient.assertComplete();
});

test('pressing play causes the audio file to play', async () => {
  const { playSpy } = renderScreen();

  await userEvent.click(await screen.findByText('Play Audio'));

  expect(playSpy).toHaveBeenCalledTimes(1);
});

test('play button is disabled when sound is playing', async () => {
  const { audioElement, playSpy } = renderScreen();

  await userEvent.click(await screen.findByText('Play Audio'));

  expect(playSpy).toHaveBeenCalledTimes(1);
  const playingButton = await screen.findByRole('button', {
    name: 'Audio is Playing',
  });
  expect(playingButton).toBeDisabled();

  fireEvent(audioElement, new Event('ended'));
  const playButton = await screen.findByRole('button', {
    name: 'Play Audio',
  });
  expect(playButton).not.toBeDisabled();
});

test('user confirms sound is audible', async () => {
  expect(onClose).toHaveBeenCalledTimes(0);
  apiMock.expectAddDiagnosticRecord({
    type: 'mark-scan-headphone-input',
    outcome: 'pass',
  });
  renderScreen();
  await userEvent.click(await screen.findByText('Sound Is Audible'));

  expect(onClose).toHaveBeenCalledTimes(1);
});

test('user confirms sound is not audible', async () => {
  expect(onClose).toHaveBeenCalledTimes(0);
  apiMock.expectAddDiagnosticRecord({
    type: 'mark-scan-headphone-input',
    outcome: 'fail',
  });
  renderScreen();
  await userEvent.click(await screen.findByText('Sound Is Not Audible'));

  expect(onClose).toHaveBeenCalledTimes(1);
});
