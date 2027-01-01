import { expect, test, vi } from 'vitest';

import type { TtsStringDefault } from '@votingworks/hub-backend';
import {
  type Contest,
  ElectionStringKey,
  type YesNoContest,
} from '@votingworks/types';

import { AudioEditor, type AudioEditorProps } from './audio_editor.tsx';
import {
  createMockApiClient,
  type MockApiClient,
  provideApi,
} from '../../test/api_helpers.tsx';
import {
  AudioEditorPanel,
  type AudioEditorPanelProps,
} from './audio_editor_panel.tsx';
import { render, screen } from '../../test/react_testing_library.ts';

vi.mock('./audio_editor.tsx');

const EDITOR_TEST_ID = 'TtsTextEditor';

const electionId = 'election-1';
const jurisdictionId = 'jurisdiction-1';
const languageCode = 'en';

test('renders editor, along with a preview of the original text', () => {
  const ttsDefault: TtsStringDefault = {
    key: ElectionStringKey.STATE_NAME,
    text: 'CA',
  };

  const mockApi = createMockApiClient();
  setUpEditorMock({ electionId, languageCode, jurisdictionId, ttsDefault });

  const header = <h1>Election Audio: State</h1>;

  renderPanel(mockApi, {
    electionId,
    header,
    languageCode,
    jurisdictionId,
    ttsDefault,
  });

  mockApi.assertComplete();
  screen.getByRole('heading', { name: 'Election Audio: State' });
  screen.getByText('CA');
  screen.getByTestId(EDITOR_TEST_ID);
});

test('renders contest descriptions using original, unstripped HTML', async () => {
  const mockContest: Partial<YesNoContest> = {
    id: 'contest-1',
    description: '<p>Do you <strong>agree</strong>?</p>',
    type: 'yesno',
  };

  const mockApi = createMockApiClient();
  mockApi.listContests
    .expectCallWith({ electionId })
    .resolves([mockContest as Contest]);

  const ttsDefault: TtsStringDefault = {
    key: ElectionStringKey.CONTEST_DESCRIPTION,
    subkey: mockContest.id,
    text: 'Do you agree?',
  };
  setUpEditorMock({ electionId, languageCode, jurisdictionId, ttsDefault });

  renderPanel(mockApi, {
    electionId,
    header: null,
    languageCode,
    jurisdictionId,
    ttsDefault,
  });

  const strong = await screen.findByText('agree');
  expect(strong.tagName).toEqual('STRONG');
  expect(strong.parentElement).toHaveTextContent('Do you agree?');
  mockApi.assertComplete();
  screen.getByTestId(EDITOR_TEST_ID);
});

test('sanitizes contest description HTML', async () => {
  const mockContest: Partial<YesNoContest> = {
    id: 'contest-1',
    description:
      '<p>Do you agree?</p>' +
      '<img src="https://attacker.example/x" onerror="window.xss = 1">' +
      '<img src="/auth/logout">' +
      '<a href="/auth/logout" target="_top">More info</a>' +
      '<script>window.xss = 2</script>',
    type: 'yesno',
  };

  const mockApi = createMockApiClient();
  mockApi.listContests
    .expectCallWith({ electionId })
    .resolves([mockContest as Contest]);

  const ttsDefault: TtsStringDefault = {
    key: ElectionStringKey.CONTEST_DESCRIPTION,
    subkey: mockContest.id,
    text: 'Do you agree?',
  };
  setUpEditorMock({ electionId, languageCode, jurisdictionId, ttsDefault });

  const { container } = renderPanel(mockApi, {
    electionId,
    header: null,
    languageCode,
    jurisdictionId,
    ttsDefault,
  });

  await screen.findByText('Do you agree?');
  expect(container.querySelector('script')).toBeNull();
  expect(container.querySelector('[onerror]')).toBeNull();
  expect(container.querySelector('img')).toBeNull();
  const link = container.querySelector('a');
  expect(link).not.toHaveAttribute('href');
  expect(link).not.toHaveAttribute('target');
  mockApi.assertComplete();
});

function renderPanel(mockApi: MockApiClient, props: AudioEditorPanelProps) {
  return render(provideApi(mockApi, <AudioEditorPanel {...props} />));
}

function setUpEditorMock(expectedProps: AudioEditorProps) {
  vi.mocked(AudioEditor).mockImplementation((props) => {
    expect(props).toEqual(expectedProps);

    return <div data-testid={EDITOR_TEST_ID} />;
  });
}
