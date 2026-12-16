import { expect, test, vi } from 'vitest';

import type { CastVoteRecordFileRecord as CvrImport } from '@votingworks/admin-backend';

import { deferred } from '@votingworks/basics';
import { userEvent } from '@testing-library/user-event';
import { screen, waitFor } from '../../../test/react_testing_library.tsx';
import { RemoveImportModal } from './remove_import_modal.tsx';
import { renderInAppContext } from '../../../test/render_in_app_context.tsx';
import { createApiMock } from '../../../test/helpers/mock_api_client.ts';

const exportDate = new Date('2020-01-02T18:00:00');
const fileId = 'import1';

test('shows CVR import details', async () => {
  const api = createApiMock();
  api.expectGetNumCvrsNotInOtherCvrFiles(fileId, 4112);

  renderInAppContext(
    <RemoveImportModal
      close={vi.fn()}
      cvrImport={mockCvrImport({ numCvrsImported: 4112 })}
    />,
    { apiMock: api }
  );

  await screen.findByRole('heading', { name: 'Remove CVR File' });
  screen.getByText(/The 4,112 CVRs.+will be permanently deleted/);
  screen.getByText('Exported:');
  screen.getByText(/2020.+6:00 PM/);
  screen.getByText('Scanners:');
  screen.getByText('SCAN-001');
});

test.each<{
  description: string;
  numCvrsImported: number;
  numCvrsNotInOtherFiles: number;
  expectedSummary: string;
}>([
  {
    description: 'file with no CVRs',
    numCvrsImported: 0,
    numCvrsNotInOtherFiles: 0,
    expectedSummary:
      'No CVRs will be deleted and tallies will not change. This file has no CVRs.',
  },
  {
    description: 'no CVRs shared with another file',
    numCvrsImported: 4112,
    numCvrsNotInOtherFiles: 4112,
    expectedSummary:
      'The 4,112 CVRs loaded from this file will be permanently deleted and their tallies will be removed from reports.',
  },
  {
    description: 'single CVR',
    numCvrsImported: 1,
    numCvrsNotInOtherFiles: 1,
    expectedSummary:
      'The 1 CVR loaded from this file will be permanently deleted and their tallies will be removed from reports.',
  },
  {
    description: 'some CVRs shared with another file',
    numCvrsImported: 1053,
    numCvrsNotInOtherFiles: 3,
    expectedSummary:
      '3 of the 1,053 CVRs loaded from this file will be permanently deleted and their tallies will be removed from reports. The other 1,050 CVRs were also loaded from another file and will be kept.',
  },
  {
    description: 'all but one CVR shared with another file',
    numCvrsImported: 2,
    numCvrsNotInOtherFiles: 1,
    expectedSummary:
      '1 of the 2 CVRs loaded from this file will be permanently deleted and their tallies will be removed from reports. The other CVR was also loaded from another file and will be kept.',
  },
  {
    description: 'all CVRs shared with another file',
    numCvrsImported: 1050,
    numCvrsNotInOtherFiles: 0,
    expectedSummary:
      'No CVRs will be deleted and tallies will not change. All 1,050 CVRs in this file were also loaded from another file.',
  },
  {
    description: 'single CVR shared with another file',
    numCvrsImported: 1,
    numCvrsNotInOtherFiles: 0,
    expectedSummary:
      'No CVRs will be deleted and tallies will not change. The CVR in this file was also loaded from another file.',
  },
])(
  'says which CVRs will be deleted - $description',
  async ({ numCvrsImported, numCvrsNotInOtherFiles, expectedSummary }) => {
    const api = createApiMock();
    api.expectGetNumCvrsNotInOtherCvrFiles(fileId, numCvrsNotInOtherFiles);

    renderInAppContext(
      <RemoveImportModal
        close={vi.fn()}
        cvrImport={mockCvrImport({ numCvrsImported })}
      />,
      { apiMock: api }
    );

    await screen.findByText(expectedSummary);
  }
);

test('loading state', async () => {
  const api = createApiMock();

  const { promise, resolve } = deferred<void>();
  api.expectGetNumCvrsNotInOtherCvrFiles(fileId, 1);
  api.apiClient.deleteCvrFile.expectCallWith({ fileId }).returns(promise);

  renderInAppContext(
    <RemoveImportModal
      close={vi.fn()}
      cvrImport={mockCvrImport({ numCvrsImported: 1 })}
    />,
    { apiMock: api }
  );

  await userEvent.click(await screen.findButton('Remove'));
  await waitFor(() => api.assertComplete());

  expect(screen.getButton('Removing')).toBeDisabled();
  expect(screen.getButton('Cancel')).toBeDisabled();

  resolve();
  expect(await screen.findButton('Remove')).toBeEnabled();
  expect(screen.getButton('Cancel')).toBeEnabled();
});

function mockCvrImport(partial: Partial<CvrImport>): CvrImport {
  return {
    createdAt: exportDate.toISOString(),
    electionId: 'election1',
    exportTimestamp: exportDate.toISOString(),
    filename: 'import1.json',
    id: fileId,
    numCvrsImported: 1,
    source: 'usb',
    pollingPlaceIds: ['place1'],
    precinctIds: ['precinct1'],
    scannerIds: ['SCAN-001'],
    sha256Hash: 'hash',
    ...partial,
  };
}
