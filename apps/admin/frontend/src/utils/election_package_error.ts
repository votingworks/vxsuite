import type { ElectionPackageError } from '@votingworks/backend';
import { throwIllegalValue } from '@votingworks/basics';
import { systemLimitViolationToString } from '@votingworks/utils';

/** Describes why an election package couldn't be read, for the user. */
export function electionPackageErrorMessage(
  error: ElectionPackageError
): string {
  switch (error.type) {
    case 'invalid-zip':
      return 'Invalid election package zip file.';
    case 'invalid-election':
      return 'Invalid election definition file.';
    case 'invalid-system-settings':
      return 'Invalid system settings file.';
    case 'invalid-metadata':
      return 'Invalid metadata file.';
    case 'system-limit-violation':
      return systemLimitViolationToString(error.violation);
    default: {
      throwIllegalValue(error, 'type');
    }
  }
}
