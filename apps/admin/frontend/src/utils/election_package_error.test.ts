import { expect, test } from 'vitest';
import { SYSTEM_LIMITS } from '@votingworks/types';
import { electionPackageErrorMessage } from './election_package_error.ts';

test('electionPackageErrorMessage', () => {
  expect(
    electionPackageErrorMessage({ type: 'file-not-on-usb-drive' })
  ).toEqual('The file must be on the USB drive.');
  expect(electionPackageErrorMessage({ type: 'invalid-zip' })).toEqual(
    'Invalid election package zip file.'
  );
  expect(electionPackageErrorMessage({ type: 'invalid-election' })).toEqual(
    'Invalid election definition file.'
  );
  expect(
    electionPackageErrorMessage({ type: 'invalid-system-settings' })
  ).toEqual('Invalid system settings file.');
  expect(electionPackageErrorMessage({ type: 'invalid-metadata' })).toEqual(
    'Invalid metadata file.'
  );
  expect(
    electionPackageErrorMessage({
      type: 'system-limit-violation',
      violation: {
        limitScope: 'election',
        limitType: 'ballotStyles',
        valueExceedingLimit: SYSTEM_LIMITS.election.ballotStyles + 1,
      },
    })
  ).toEqual(
    'Number of ballot styles in election (5001) exceeds system limit of 5000.'
  );
});
