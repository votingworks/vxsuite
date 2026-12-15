import { Buffer } from 'node:buffer';
import { beforeEach, describe, expect, test, vi } from 'vitest';
import {
  electionFamousNames2021Fixtures,
  electionTwoPartyPrimaryFixtures,
  readElectionGeneralDefinition,
} from '@votingworks/fixtures';
import { LogEventId } from '@votingworks/logging';
import {
  BooleanEnvironmentVariableName,
  CONFIGURATION_PACKAGE_FOLDER,
  generateElectionBasedSubfolderName,
  getFeatureFlagMock,
} from '@votingworks/utils';
import { assertDefined, err, ok } from '@votingworks/basics';
import {
  asStoredElectionDefinition,
  mockElectionManagerUser,
  mockSessionExpiresAt,
  createElectionDefinitionCdf,
  suppressingConsoleOutput,
  zipFile,
  toSplitFileElection,
} from '@votingworks/test-utils';
import {
  mockElectionPackageFileTree,
  type PartialElectionPackage,
} from '@votingworks/backend/test-utils';
import type { InsertedSmartCardAuthApi } from '@votingworks/auth';
import {
  constructElectionKey,
  DEFAULT_SYSTEM_SETTINGS,
  DEV_MACHINE_ID,
  type ElectionDefinition,
  ElectionPackageFileName,
  LATEST_METADATA,
} from '@votingworks/types';
import { configureApp } from '../test/helpers/shared_helpers.ts';
import {
  scanBallot,
  testWithApp,
  withApp,
  type AppContext,
} from '../test/helpers/scanner_helpers.ts';
import type { PrecinctScannerPollsInfo } from './index.ts';

const electionGeneralDefinition = readElectionGeneralDefinition();
const electionGeneral = electionGeneralDefinition.election;

vi.setConfig({ testTimeout: 30_000 });

const mockFeatureFlagger = getFeatureFlagMock();

vi.mock(import('@votingworks/utils'), async (importActual) => ({
  ...(await importActual()),
  isFeatureFlagEnabled: (flag) => mockFeatureFlagger.isEnabled(flag),
}));

function mockElectionManager(
  mockAuth: InsertedSmartCardAuthApi,
  electionDefinition: ElectionDefinition
) {
  vi.mocked(mockAuth.getAuthStatus).mockImplementation(() =>
    Promise.resolve({
      status: 'logged_in',
      user: mockElectionManagerUser({
        electionKey: constructElectionKey(electionDefinition.election),
      }),
      sessionExpiresAt: mockSessionExpiresAt(),
    })
  );
}

function mockLoggedOut(mockAuth: InsertedSmartCardAuthApi) {
  vi.mocked(mockAuth.getAuthStatus).mockImplementation(() =>
    Promise.resolve({ status: 'logged_out', reason: 'no_card' })
  );
}

beforeEach(() => {
  mockFeatureFlagger.resetFeatureFlags();
  mockFeatureFlagger.enableFeatureFlag(
    BooleanEnvironmentVariableName.SKIP_ELECTION_PACKAGE_AUTHENTICATION
  );
});

test('uses machine config from env', async () => {
  const originalEnv = process.env;
  process.env = {
    ...originalEnv,
    VX_MACHINE_ID: 'test-machine-id',
    VX_CODE_VERSION: 'test-code-version',
  };

  await withApp(async ({ apiClient }) => {
    expect(await apiClient.getMachineConfig()).toEqual({
      machineId: 'test-machine-id',
      codeVersion: 'test-code-version',
    });
  });

  process.env = originalEnv;
});

test('uses default machine config if not set', async () => {
  await withApp(async ({ apiClient }) => {
    expect(await apiClient.getMachineConfig()).toEqual({
      machineId: DEV_MACHINE_ID,
      codeVersion: 'dev',
    });
  });
});

test("fails to configure if there's no election package on the usb drive", async () => {
  await withApp(async ({ apiClient, mockAuth, mockUsbDrive, logger }) => {
    mockElectionManager(mockAuth, electionGeneralDefinition);
    mockUsbDrive.insertUsbDrive({});
    expect(await apiClient.configureFromElectionPackageOnUsbDrive()).toEqual(
      err({ type: 'no_election_package' })
    );

    expect(logger.logAsCurrentRole).toHaveBeenLastCalledWith(
      LogEventId.ElectionConfigured,
      expect.objectContaining({
        disposition: 'failure',
      })
    );

    mockUsbDrive.insertUsbDrive({});
    expect(await apiClient.configureFromElectionPackageOnUsbDrive()).toEqual(
      err({ type: 'no_election_package' })
    );
  });
});

test('cleans up when audio clip streaming fails during configure', async () => {
  await withApp(async ({ apiClient, mockAuth, mockUsbDrive, workspace }) => {
    const workspaceUnconfigureSpy = vi.spyOn(workspace, 'unconfigure');

    mockElectionManager(mockAuth, electionGeneralDefinition);
    mockUsbDrive.insertUsbDrive({
      [generateElectionBasedSubfolderName(
        electionGeneral,
        electionGeneralDefinition.ballotHash
      )]: {
        [CONFIGURATION_PACKAGE_FOLDER]: {
          'test-election-package.zip': await zipFile({
            [ElectionPackageFileName.ELECTION]:
              electionGeneralDefinition.electionData,
            [ElectionPackageFileName.METADATA]: JSON.stringify(LATEST_METADATA),
            [ElectionPackageFileName.SYSTEM_SETTINGS]: JSON.stringify(
              DEFAULT_SYSTEM_SETTINGS
            ),
            [ElectionPackageFileName.APP_STRINGS]: JSON.stringify({}),
            [ElectionPackageFileName.AUDIO_CLIPS]:
              'not a valid audio clip line',
          }),
        },
      },
    });

    expect(workspaceUnconfigureSpy).not.toHaveBeenCalled();

    await expect(
      apiClient.configureFromElectionPackageOnUsbDrive()
    ).rejects.toThrow();
    expect((await apiClient.getConfig()).electionDefinition).toBeUndefined();
    expect(workspaceUnconfigureSpy).toHaveBeenCalledOnce();
  });
});

test('fails to configure election package if logged out', async () => {
  await withApp(async ({ apiClient, mockAuth, mockUsbDrive }) => {
    mockUsbDrive.insertUsbDrive({});
    mockLoggedOut(mockAuth);
    expect(await apiClient.configureFromElectionPackageOnUsbDrive()).toEqual(
      err({ type: 'auth_required_before_election_package_load' })
    );
  });
});

test('fails to configure election package if election definition on card does not match that of the election package', async () => {
  await withApp(async ({ apiClient, mockUsbDrive, mockAuth }) => {
    mockElectionManager(
      mockAuth,
      electionFamousNames2021Fixtures.readElectionDefinition()
    );
    mockUsbDrive.insertUsbDrive(
      await mockElectionPackageFileTree({
        electionDefinition: electionGeneralDefinition,
      })
    );
    expect(await apiClient.configureFromElectionPackageOnUsbDrive()).toEqual(
      err({ type: 'election_key_mismatch' })
    );
  });
});

test('in single-location election, auto-select polling place on configure', async () => {
  const fixtures = electionTwoPartyPrimaryFixtures;
  const electionDefinition = fixtures.makeSinglePrecinctElectionDefinition();

  const { election } = electionDefinition;
  const defaultPollingPlace = assertDefined(election.pollingPlaces?.[0]);

  await withApp(async ({ apiClient, mockUsbDrive, mockAuth, logger }) => {
    mockElectionManager(mockAuth, electionDefinition);
    mockUsbDrive.insertUsbDrive(
      await mockElectionPackageFileTree({
        electionDefinition,
      })
    );
    expect(await apiClient.configureFromElectionPackageOnUsbDrive()).toEqual(
      ok()
    );
    expect(logger.logAsCurrentRole).toHaveBeenLastCalledWith(
      LogEventId.ElectionConfigured,
      expect.objectContaining({
        disposition: 'success',
      })
    );
    const config = await apiClient.getConfig();
    expect(config.pollingPlaceId).toEqual(defaultPollingPlace.id);
    expect(config.electionDefinition).toEqual(
      asStoredElectionDefinition(electionDefinition)
    );
    expect(config.electionPackageHash).toEqual(expect.any(String));
  });
});

test('setPollingPlaceId will reset polls to closed', async () => {
  await withApp(async (ctx) => {
    const { apiClient, mockUsbDrive, mockAuth, logger, workspace } = ctx;
    await configureApp(apiClient, mockAuth, mockUsbDrive);

    expect(await apiClient.getPollsInfo()).toEqual<PrecinctScannerPollsInfo>({
      pollsState: 'polls_open',
      lastPollsTransition: {
        type: 'open_polls',
        time: expect.anything(),
        ballotCount: 0,
      },
    });

    const electionRecord = assertDefined(workspace.store.getElectionRecord());
    const { election } = electionRecord.electionDefinition;
    const place = assertDefined(election.pollingPlaces)[0]!;
    await apiClient.setPollingPlaceId({ id: place.id });

    expect(await apiClient.getPollsInfo()).toEqual<PrecinctScannerPollsInfo>({
      pollsState: 'polls_closed_initial',
    });
    expect(logger.logAsCurrentRole).toHaveBeenLastCalledWith(
      LogEventId.PollingPlaceChanged,
      {
        disposition: 'success',
        message: `User set the polling place for the machine to ${place.name}`,
      }
    );
  });
});

test('cannot set polling place in polls_closed_final state', async () => {
  await suppressingConsoleOutput(() =>
    withApp(async (ctx) => {
      const { apiClient, mockUsbDrive, mockAuth, workspace } = ctx;
      await configureApp(apiClient, mockAuth, mockUsbDrive);

      const electionRecord = assertDefined(workspace.store.getElectionRecord());
      const { election } = electionRecord.electionDefinition;
      const place = assertDefined(election.pollingPlaces)[0]!;

      workspace.store.transitionPolls({ time: 0, type: 'close_polls' });

      const res = apiClient.setPollingPlaceId({ id: place.id });
      await expect(res).rejects.toThrow();
    })
  );
});

test('switching ballot casting modes clears polling place selection', async () => {
  await withApp(async (ctx) => {
    const { apiClient, mockUsbDrive, mockAuth, logger, workspace } = ctx;
    await configureApp(apiClient, mockAuth, mockUsbDrive);

    const electionRecord = assertDefined(workspace.store.getElectionRecord());
    const { election } = electionRecord.electionDefinition;
    const place = assertDefined(election.pollingPlaces)[0]!;

    await apiClient.setPollingPlaceId({ id: place.id });
    workspace.store.transitionPolls({ time: 0, type: 'pause_voting' });

    const ballotCastingMode = 'early_voting';
    const res = await apiClient.setBallotCastingMode({ ballotCastingMode });
    expect(res).toEqual(ok());

    const config = await apiClient.getConfig();
    expect(config.pollingPlaceId).toBeUndefined();

    const updatedPolls = await apiClient.getPollsInfo();
    expect(updatedPolls.pollsState).toEqual('polls_closed_initial');

    expect(logger.logAsCurrentRole).toHaveBeenLastCalledWith(
      LogEventId.SetBallotCastingMode,
      {
        disposition: 'success',
        message: 'Successfully set ballot casting mode to early_voting.',
      }
    );
  });
});

test('switching ballot casting modes is blocked while polls are open', async () => {
  await withApp(async (ctx) => {
    const { apiClient, mockUsbDrive, mockAuth, logger } = ctx;
    await configureApp(apiClient, mockAuth, mockUsbDrive);
    const { pollingPlaceId } = await apiClient.getConfig();

    const message =
      "Couldn't set ballot casting mode because polls are in state: polls_open";
    expect(
      await apiClient.setBallotCastingMode({
        ballotCastingMode: 'early_voting',
      })
    ).toEqual(err(new Error(message)));

    expect(await apiClient.getConfig()).toMatchObject({
      ballotCastingMode: 'election_day',
      pollingPlaceId,
    });
    expect(logger.logAsCurrentRole).toHaveBeenLastCalledWith(
      LogEventId.SetBallotCastingMode,
      { disposition: 'failure', message }
    );
  });
});

test('switching ballot casting modes is blocked once ballots are counted', async () => {
  await withApp(async (ctx) => {
    const { apiClient, mockUsbDrive, mockAuth, mockScanner, clock, logger } =
      ctx;
    const { store } = ctx.workspace;
    await configureApp(apiClient, mockAuth, mockUsbDrive, { testMode: true });
    const { pollingPlaceId } = await apiClient.getConfig();

    await scanBallot(mockScanner, clock, apiClient, store, 0);
    await apiClient.pauseVoting();

    const message =
      "Couldn't set ballot casting mode because ballots have been counted";
    expect(
      await apiClient.setBallotCastingMode({
        ballotCastingMode: 'early_voting',
      })
    ).toEqual(err(new Error(message)));

    expect(store.getBallotsCounted()).toEqual(1);
    expect(await apiClient.getPollsInfo()).toMatchObject({
      pollsState: 'polls_paused',
    });
    expect(await apiClient.getConfig()).toMatchObject({
      ballotCastingMode: 'election_day',
      pollingPlaceId,
    });
    expect(logger.logAsCurrentRole).toHaveBeenLastCalledWith(
      LogEventId.SetBallotCastingMode,
      { disposition: 'failure', message }
    );
  });
});

test('setTestMode false will reset polls to closed', async () => {
  await withApp(async ({ apiClient, mockUsbDrive, mockAuth, logger }) => {
    await configureApp(apiClient, mockAuth, mockUsbDrive);

    expect(await apiClient.getPollsInfo()).toEqual<PrecinctScannerPollsInfo>({
      pollsState: 'polls_open',
      lastPollsTransition: {
        type: 'open_polls',
        time: expect.anything(),
        ballotCount: 0,
      },
    });

    expect(logger.logAsCurrentRole).toHaveBeenCalledTimes(5);
    await apiClient.setTestMode({
      isTestMode: false,
    });
    expect(logger.logAsCurrentRole).toHaveBeenCalledTimes(7);
    expect(logger.logAsCurrentRole).toHaveBeenLastCalledWith(
      LogEventId.ToggledTestMode,
      {
        disposition: 'success',
        message: expect.anything(),
        isTestMode: false,
      }
    );
    expect(await apiClient.getPollsInfo()).toEqual<PrecinctScannerPollsInfo>({
      pollsState: 'polls_closed_initial',
    });
  });
});

test('setIsSoundMuted logs', async () => {
  await withApp(async ({ apiClient, mockUsbDrive, mockAuth, logger }) => {
    await configureApp(apiClient, mockAuth, mockUsbDrive);
    expect(await apiClient.getConfig()).toMatchObject(
      expect.objectContaining({
        isSoundMuted: false,
      })
    );

    await apiClient.setIsSoundMuted({
      isSoundMuted: true,
    });
    expect(logger.logAsCurrentRole).toHaveBeenLastCalledWith(
      LogEventId.SoundToggled,
      {
        disposition: 'success',
        message: expect.anything(),
        isSoundMuted: true,
      }
    );
    expect(await apiClient.getConfig()).toMatchObject(
      expect.objectContaining({
        isSoundMuted: true,
      })
    );
  });
});

test('unconfiguring machine', async () => {
  await withApp(
    async ({ apiClient, mockUsbDrive, workspace, mockAuth, logger }) => {
      await configureApp(apiClient, mockAuth, mockUsbDrive);
      expect(workspace.store.getElectionPackageStore().hasElection()).toEqual(
        true
      );

      vi.spyOn(workspace, 'unconfigure');

      await apiClient.unconfigureElection();

      expect(workspace.unconfigure).toHaveBeenCalledTimes(1);
      expect(workspace.store.hasElection()).toEqual(false);
      expect(workspace.store.getElectionPackageStore().hasElection()).toEqual(
        false
      );
      expect(logger.logAsCurrentRole).toHaveBeenLastCalledWith(
        LogEventId.ElectionUnconfigured,
        expect.objectContaining({
          disposition: 'success',
        })
      );
    }
  );
});

test('configure with CDF election', async () => {
  await withApp(async ({ apiClient, mockUsbDrive, mockAuth }) => {
    const cdfElectionDefinition = createElectionDefinitionCdf(electionGeneral);
    await configureApp(apiClient, mockAuth, mockUsbDrive, {
      electionPackage: {
        electionDefinition: cdfElectionDefinition,
      },
    });

    const config = await apiClient.getConfig();
    expect(config.electionDefinition!.election.id).toEqual(electionGeneral.id);

    // Ensure loading auth election key from db works
    mockElectionManager(mockAuth, cdfElectionDefinition);
    expect(await apiClient.getAuthStatus()).toMatchObject({
      status: 'logged_in',
    });
  });
});

describe('populates ballot meta store', () => {
  const fixtures = electionFamousNames2021Fixtures;
  const electionDefinition = fixtures.readElectionDefinition();
  const { election } = electionDefinition;

  testWithApp('for single-file elections', async (ctx) => {
    mockElectionManager(ctx.mockAuth, electionDefinition);

    await configureFromUsb(ctx, {
      electionDefinition,
      systemSettings: {
        ...DEFAULT_SYSTEM_SETTINGS,
        splitElectionDefinition: false,
      },
    });

    for (const bs of election.ballotStyles) {
      expect(
        ctx.workspace.store.getBallotPositionsStore().getPositions(bs.id)
      ).toEqual(bs.ballotPositions);
      expect(
        ctx.workspace.store
          .getCandidateOrderingsStore()
          .getCandidateOrderings(bs)
      ).toEqual(bs.orderedCandidatesByContest);
    }
  });

  testWithApp('for split-file elections', async (ctx) => {
    mockElectionManager(ctx.mockAuth, electionDefinition);

    const splitElection = toSplitFileElection(election);

    await configureFromUsb(ctx, {
      ballotPositions: splitElection.ballotPositions,
      candidateOrderings: splitElection.candidateOrderings,
      electionDefinition: {
        ballotHash: 'unused',
        election: splitElection.election,
        electionData: Buffer.from(JSON.stringify(splitElection.election)),
      },
      systemSettings: {
        ...DEFAULT_SYSTEM_SETTINGS,
        splitElectionDefinition: true,
      },
    });

    const electionRecord = ctx.workspace.store.getElectionRecord();
    const storedElection = electionRecord?.electionDefinition.election;
    expect(storedElection).toEqual(splitElection.election);

    for (const bs of election.ballotStyles) {
      expect(
        ctx.workspace.store.getBallotPositionsStore().getPositions(bs.id)
      ).toEqual(bs.ballotPositions);
      expect(
        ctx.workspace.store
          .getCandidateOrderingsStore()
          .getCandidateOrderings(bs)
      ).toEqual(bs.orderedCandidatesByContest);
    }
  });
});

async function configureFromUsb(ctx: AppContext, pkg: PartialElectionPackage) {
  ctx.mockUsbDrive.insertUsbDrive(await mockElectionPackageFileTree(pkg));
  const res = await ctx.apiClient.configureFromElectionPackageOnUsbDrive();
  res.unsafeUnwrap();
}
