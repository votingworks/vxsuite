import { afterEach, beforeEach, describe, test } from 'vitest';
import { userEvent } from '@testing-library/user-event';
import { readElectionGeneralDefinition } from '@votingworks/fixtures';
import type { InsertedSmartCardAuth } from '@votingworks/types';
import type { VxRenderResult } from '@votingworks/ui/test-utils';
import { render } from '../../test/test_utils.tsx';
import {
  createApiMock,
  type ApiMock,
} from '../../test/helpers/mock_api_client.tsx';
import { screen } from '../../test/react_testing_library.tsx';
import { BallotInvalidatedPage } from './ballot_invalidated_page.tsx';
import {
  mockCardlessVoterLoggedInAuth,
  mockPollWorkerAuth,
} from '../../test/helpers/mock_auth.ts';

const electionGeneralDefinition = readElectionGeneralDefinition();

let apiMock: ApiMock;
beforeEach(() => {
  apiMock = createApiMock();
});

afterEach(() => {
  apiMock.mockApiClient.assertComplete();
});

function renderWithAuthAndBallotContext(
  authStatus:
    | InsertedSmartCardAuth.CardlessVoterLoggedIn
    | InsertedSmartCardAuth.PollWorkerLoggedIn,
  paperPresent: boolean = true
): VxRenderResult {
  return render(
    <BallotInvalidatedPage
      authStatus={authStatus}
      paperPresent={paperPresent}
    />,
    {
      apiMock,
    }
  );
}

describe('with poll worker auth', () => {
  test('renders the correct message when paper is present', () => {
    const electionDefinition = electionGeneralDefinition;
    const auth = mockPollWorkerAuth(electionDefinition);
    renderWithAuthAndBallotContext(auth);

    screen.getByText('Remove Ballot');
  });

  test('renders the correct message when paper is not present', () => {
    const electionDefinition = electionGeneralDefinition;
    const auth = mockPollWorkerAuth(electionDefinition);
    renderWithAuthAndBallotContext(auth, false);

    screen.getByText('Ballot Removed');
    screen.getByText('Remember to spoil the ballot.');
  });

  test('calls confirmInvalidateBallot when button is clicked', async () => {
    const electionDefinition = electionGeneralDefinition;
    apiMock.expectConfirmInvalidateBallot();
    const auth = mockPollWorkerAuth(electionDefinition);
    renderWithAuthAndBallotContext(auth, false);

    await userEvent.click(screen.getByText('Continue'));
  });
});

describe('with cardless voter auth', () => {
  test('renders instructions to alert a poll worker', async () => {
    const electionDefinition = electionGeneralDefinition;

    const auth = mockCardlessVoterLoggedInAuth(electionDefinition);
    renderWithAuthAndBallotContext(auth);

    await screen.findByText('Ask a poll worker for help');
    await screen.findByText('Insert a poll worker card to continue.');
  });
});
