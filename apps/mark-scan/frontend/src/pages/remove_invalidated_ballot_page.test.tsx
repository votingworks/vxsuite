import { afterEach, beforeEach, test } from 'vitest';
import { userEvent } from '@testing-library/user-event';
import { screen } from '../../test/react_testing_library.tsx';
import { render } from '../../test/test_utils.tsx';
import {
  type ApiMock,
  createApiMock,
} from '../../test/helpers/mock_api_client.tsx';
import { ApiProvider } from '../api_provider.tsx';
import { RemoveInvalidatedBallotPage } from './remove_invalidated_ballot_page.tsx';

let apiMock: ApiMock;

beforeEach(() => {
  apiMock = createApiMock();
});

afterEach(() => {
  apiMock.mockApiClient.assertComplete();
});

test('continue button', async () => {
  render(
    <ApiProvider apiClient={apiMock.mockApiClient} noAudio>
      <RemoveInvalidatedBallotPage paperPresent={false} />
    </ApiProvider>
  );

  apiMock.expectConfirmInvalidateBallot();

  await userEvent.click(screen.getByText('Continue'));
});
