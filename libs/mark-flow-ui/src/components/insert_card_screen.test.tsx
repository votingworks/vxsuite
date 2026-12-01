import { beforeEach, describe, expect, test, vi } from 'vitest';

import { readElectionGeneralDefinition } from '@votingworks/fixtures';

import type { PollsState } from '@votingworks/types';
import { ElectionInfoBar, type ElectionInfoBarProps } from '@votingworks/ui';
import { assertDefined } from '@votingworks/basics';
import { render, screen } from '../../test/react_testing_library.tsx';
import { InsertCardScreen } from './insert_card_screen.tsx';

vi.mock(import('@votingworks/ui'), async (importActual) => ({
  ...(await importActual()),
  ElectionInfoBar: vi.fn(),
}));
const MOCK_ELECTION_INFO_BAR_ID = 'MockElectionInfoBar';
const MockElectionInfoBar = vi.mocked(ElectionInfoBar);

const electionDefinition = readElectionGeneralDefinition();

beforeEach(() => {
  MockElectionInfoBar.mockReturnValue(
    <div data-testid={MOCK_ELECTION_INFO_BAR_ID} />
  );
});

describe('polls states', () => {
  interface Spec {
    pollsState: PollsState;
    heading: string;
  }

  const specs: Spec[] = [
    { pollsState: 'polls_closed_initial', heading: 'Polls Closed' },
    { pollsState: 'polls_open', heading: 'Insert Card' },
    { pollsState: 'polls_paused', heading: 'Voting Paused' },
    { pollsState: 'polls_closed_final', heading: 'Polls Closed' },
  ];

  for (const spec of specs) {
    test(`with pollsState = ${spec.pollsState}`, () => {
      render(
        <InsertCardScreen
          pollingPlaceId="a-polling-place"
          electionDefinition={electionDefinition}
          electionPackageHash="package-hash"
          isLiveMode
          pollsState={spec.pollsState}
        />
      );

      screen.getByRole('heading', { name: spec.heading });
      expect(screen.queryByText(/test ballot mode/i)).not.toBeInTheDocument();
    });
  }
});

test('renders election info bar', () => {
  render(
    <InsertCardScreen
      pollingPlaceId="a-polling-place"
      electionDefinition={electionDefinition}
      electionPackageHash="package-hash"
      isLiveMode
      pollsState="polls_open"
    />
  );

  screen.getByTestId(MOCK_ELECTION_INFO_BAR_ID);
  const props = assertDefined(MockElectionInfoBar.mock.lastCall)[0];
  expect(props).toEqual<ElectionInfoBarProps>({
    electionDefinition,
    electionPackageHash: 'package-hash',
    pollingPlaceId: 'a-polling-place',
  });
});

test('renders test mode banner in test mode', () => {
  render(
    <InsertCardScreen
      pollingPlaceId="a-polling-place"
      electionDefinition={electionDefinition}
      electionPackageHash="package-hash"
      isLiveMode={false}
      pollsState="polls_open"
    />
  );

  screen.getByText(/test ballot mode/i);
});

describe('low toner message', () => {
  const LOW_TONER_MESSAGE =
    'The printer is low on toner. Replace toner cartridge.';

  test('shows when toner is low', () => {
    render(
      <InsertCardScreen
        electionDefinition={electionDefinition}
        electionPackageHash="package-hash"
        isLiveMode
        isPrinterTonerLow
        pollsState="polls_open"
      />
    );

    screen.getByRole('heading', { name: 'Insert Card' });
    screen.getByText(LOW_TONER_MESSAGE);
  });

  test('hides when toner is not low', () => {
    render(
      <InsertCardScreen
        electionDefinition={electionDefinition}
        electionPackageHash="package-hash"
        isLiveMode
        pollsState="polls_open"
      />
    );

    expect(screen.queryByText(LOW_TONER_MESSAGE)).not.toBeInTheDocument();
  });

  test('hides after polls are closed', () => {
    render(
      <InsertCardScreen
        electionDefinition={electionDefinition}
        electionPackageHash="package-hash"
        isLiveMode
        isPrinterTonerLow
        pollsState="polls_closed_final"
      />
    );

    expect(screen.queryByText(LOW_TONER_MESSAGE)).not.toBeInTheDocument();
  });
});
