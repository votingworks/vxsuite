import { afterEach, beforeEach, test } from 'vitest';
import { userEvent } from '@testing-library/user-event';
import { readElectionGeneralDefinition } from '@votingworks/fixtures';
import { render } from '../../test/test_utils.tsx';
import {
  createApiMock,
  type ApiMock,
} from '../../test/helpers/mock_api_client.tsx';
import { screen } from '../../test/react_testing_library.tsx';
import { EmptyBallotBoxPage } from './empty_ballot_box_page.tsx';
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

test('requires poll worker auth', () => {
  const electionDefinition = electionGeneralDefinition;
  const authStatus = mockCardlessVoterLoggedInAuth(electionDefinition);
  render(<EmptyBallotBoxPage authStatus={authStatus} />, {
    apiMock,
  });

  screen.getByText('Insert a poll worker card to continue.');
});

test('calls expectConfirmBallotBoxEmptied when button is clicked', async () => {
  const electionDefinition = electionGeneralDefinition;
  apiMock.expectConfirmBallotBoxEmptied();
  const authStatus = mockPollWorkerAuth(electionDefinition);
  render(<EmptyBallotBoxPage authStatus={authStatus} />, {
    apiMock,
  });

  await userEvent.click(screen.getByText('Yes, Ballot Box is Empty'));
});
