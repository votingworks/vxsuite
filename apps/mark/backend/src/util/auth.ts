import {
  InsertedSmartCardAuth,
  type InsertedSmartCardAuthApi,
  type InsertedSmartCardAuthMachineState,
  MockFileCard,
  type Card,
} from '@votingworks/auth';
import { JavaCard } from '@votingworks/auth/java-card';
import { DEFAULT_SYSTEM_SETTINGS } from '@votingworks/types';
import type { BaseLogger, LoggingUserRole } from '@votingworks/logging';
import {
  BooleanEnvironmentVariableName,
  isFeatureFlagEnabled,
  isIntegrationTest,
} from '@votingworks/utils';
import type { Workspace } from './workspace.ts';

// @coverage-exclude
export function getDefaultAuth(logger: BaseLogger): {
  auth: InsertedSmartCardAuth;
  card: Card;
} {
  const card =
    isFeatureFlagEnabled(BooleanEnvironmentVariableName.USE_MOCK_CARDS) ||
    isIntegrationTest()
      ? new MockFileCard()
      : new JavaCard();
  const auth = new InsertedSmartCardAuth({
    card,
    config: { allowCardlessVoterSessions: true },
    logger,
  });
  return { auth, card };
}

export function constructAuthMachineState(
  workspace: Workspace
): InsertedSmartCardAuthMachineState {
  const electionKey = workspace.store.getElectionKey();
  const jurisdiction = workspace.store.getJurisdiction();
  const machineType = 'mark';
  const systemSettings =
    workspace.store.getSystemSettings() ?? DEFAULT_SYSTEM_SETTINGS;
  return {
    ...systemSettings.auth,
    electionKey,
    jurisdiction,
    machineType,
  };
}

export async function getUserRole(
  auth: InsertedSmartCardAuthApi,
  workspace: Workspace
): Promise<LoggingUserRole> {
  const authStatus = await auth.getAuthStatus(
    constructAuthMachineState(workspace)
  );
  return authStatus.status === 'logged_in' ? authStatus.user.role : 'unknown';
}
