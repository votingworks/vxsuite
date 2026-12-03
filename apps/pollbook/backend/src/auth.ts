import {
  DEV_JURISDICTION,
  type DippedSmartCardAuthApi,
  type DippedSmartCardAuthMachineState,
} from '@votingworks/auth';
import {
  POLL_BOOK_SYSTEM_SETTINGS,
  TEST_JURISDICTION,
  type UserRole,
} from '@votingworks/types';
import type { LoggingUserRole } from '@votingworks/logging';
import { isIntegrationTest } from '@votingworks/utils';
import type { LocalWorkspace, PeerWorkspace } from './types.ts';

const ALLOWED_USER_ROLES: readonly UserRole[] = [
  'system_administrator',
  'election_manager',
  'poll_worker',
  'vendor',
];

export function constructAuthMachineState(
  workspace: LocalWorkspace | PeerWorkspace
): DippedSmartCardAuthMachineState {
  const election = workspace.store.getElection();
  const { configuredPrecinctId } =
    workspace.store.getPollbookConfigurationInformation();

  // @coverage-defer
  const jurisdiction = isIntegrationTest()
    ? TEST_JURISDICTION
    : (process.env.VX_MACHINE_JURISDICTION ?? DEV_JURISDICTION);

  return {
    ...POLL_BOOK_SYSTEM_SETTINGS.auth,
    allowedUserRoles: ALLOWED_USER_ROLES,
    electionKey: election && {
      id: election.id,
      date: election.date,
    },
    isConfigured: Boolean(election && configuredPrecinctId),
    jurisdiction,
    machineType: 'poll-book',
  };
}

/**
 * Get the current logging user role.
 */
export async function getUserRole(
  auth: DippedSmartCardAuthApi,
  workspace: LocalWorkspace
): Promise<LoggingUserRole> {
  const authStatus = await auth.getAuthStatus(
    constructAuthMachineState(workspace)
  );
  if (authStatus.status === 'logged_in') {
    return authStatus.user.role;
  }
  return 'unknown';
}
