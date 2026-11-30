import {
  DippedSmartCardAuth,
  type DippedSmartCardAuthApi,
  type DippedSmartCardAuthMachineState,
  MockFileCard,
} from '@votingworks/auth';
import { JavaCard } from '@votingworks/auth/java_card';
import { DEFAULT_SYSTEM_SETTINGS, type UserRole } from '@votingworks/types';
import type { BaseLogger, LoggingUserRole } from '@votingworks/logging';
import {
  isFeatureFlagEnabled,
  BooleanEnvironmentVariableName as Feature,
  isIntegrationTest,
} from '@votingworks/utils';
import type { Workspace } from './workspace.ts';
import type { Store } from '../store.ts';

const ALLOWED_USER_ROLES: readonly UserRole[] = [
  'vendor',
  'system_administrator',
  'election_manager',
  'poll_worker',
];

// @coverage-exclude
export function getDefaultAuth(logger: BaseLogger): DippedSmartCardAuth {
  return new DippedSmartCardAuth({
    card:
      isFeatureFlagEnabled(Feature.USE_MOCK_CARDS) || isIntegrationTest()
        ? new MockFileCard()
        : new JavaCard(),
    config: {
      allowElectionManagersToAccessUnconfiguredMachines: true,
    },
    logger,
  });
}

export function constructAuthMachineState(
  store: Store
): DippedSmartCardAuthMachineState {
  const electionKey = store.getElectionKey();
  const machineType = 'print';
  const systemSettings = store.getSystemSettings() ?? DEFAULT_SYSTEM_SETTINGS;
  const jurisdiction = store.getJurisdiction();
  const locationConfigured = !!store.getPollingPlaceId();

  return {
    ...systemSettings.auth,
    allowedUserRoles: ALLOWED_USER_ROLES,
    electionKey,
    jurisdiction,
    machineType,
    isConfigured: !!electionKey && locationConfigured,
  };
}

export async function getUserRole(
  auth: DippedSmartCardAuthApi,
  workspace: Workspace
): Promise<LoggingUserRole> {
  const authStatus = await auth.getAuthStatus(
    constructAuthMachineState(workspace.store)
  );
  return authStatus.status === 'logged_in'
    ? authStatus.user.role
    : /* @coverage-exclude */ 'unknown';
}
