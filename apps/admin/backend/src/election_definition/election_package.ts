import { mkdir, mkdtemp, rm } from 'node:fs/promises';
import { join } from 'node:path';
import { assertDefined, extractErrorMessage } from '@votingworks/basics';
import {
  LocalFileStorageClient,
  renderElectionPackageAndBallots,
} from '@votingworks/election-definition-backend';
import { createPlaywrightRendererPool } from '@votingworks/hmpb';
import { type BaseLogger, LogEventId, Logger } from '@votingworks/logging';
import { type ElectionId, LATEST_SOFTWARE_VERSION } from '@votingworks/types';
import { configureFromElectionPackageFile } from '../configure_from_election_package.ts';
import type { Store } from '../store.ts';
import { createEnglishOnlyTranslator } from './english_only_translator.ts';
import { getMachineState } from './state.ts';

const RENDERER_POOL_SIZE = 4;

const BUILD_FAILED_ERROR =
  'An unexpected error occurred. Finalize the election again to retry.';

/** Whether the election definition's election package is being built. */
export function isElectionPackageBuildRunning(store: Store): boolean {
  const electionInfo = store.electionDefinition.getElectionInfo();
  return (
    electionInfo !== undefined &&
    store.electionDefinition.getElectionPackage(electionInfo.electionId)
      ?.status === 'building'
  );
}

/** Deletes the election definition's built election package files. */
export async function clearElectionPackageFiles(store: Store): Promise<void> {
  await rm(store.getElectionDefinitionFilesPath(), {
    recursive: true,
    force: true,
  });
}

/**
 * Renders every ballot of a finalized election definition, builds its
 * election package and configures VxAdmin with it, recording progress and the
 * result in the store.
 */
export async function buildElectionPackage({
  store,
  logger,
  electionId,
}: {
  store: Store;
  logger: BaseLogger;
  electionId: ElectionId;
}): Promise<void> {
  let scratchPath: string | undefined;
  try {
    const { stateCode, features } = assertDefined(getMachineState());
    const electionInfo = assertDefined(
      store.electionDefinition.getElectionInfo()
    );
    const { election, candidateOrderings } = assertDefined(
      store.electionDefinition.getElectionWithCandidateOrderings(electionId, {
        straightPartyVoting: !!features.STRAIGHT_PARTY_VOTING,
      })
    );
    await rm(join(store.getElectionDefinitionFilesPath(), electionId), {
      recursive: true,
      force: true,
    });
    await mkdir(store.getElectionDefinitionScratchPath(), { recursive: true });
    scratchPath = await mkdtemp(
      join(store.getElectionDefinitionScratchPath(), 'build-')
    );
    const output = await renderElectionPackageAndBallots(
      {
        translator: createEnglishOnlyTranslator(),
        createRendererPool: () =>
          createPlaywrightRendererPool(RENDERER_POOL_SIZE),
        fileStorageClient: new LocalFileStorageClient(
          store.getElectionDefinitionFilesPath()
        ),
        outputDirectory: electionId,
        scratchDir: { path: scratchPath },
        emitProgress: (label, progress, total) =>
          store.electionDefinition.updateElectionPackageProgress(electionId, {
            label,
            progress,
            total,
          }),
      },
      {
        election,
        stateCode,
        ballotLanguageConfigs: electionInfo.languageCodes.map(
          (languageCode) => ({ languages: [languageCode] })
        ),
        ballotTemplateId:
          store.electionDefinition.getBallotTemplateId(electionId),
        getCandidateOrderings: (ballotStyle) =>
          assertDefined(candidateOrderings.get(ballotStyle.groupId)),
        compact:
          store.electionDefinition.getBallotLayoutSettings(electionId).compact,
        systemSettings: store.electionDefinition.getSystemSettings(electionId),
        registeredVoterCounts:
          store.electionDefinition.getRegisteredVoterCounts(electionId),
        softwareVersion: LATEST_SOFTWARE_VERSION,
        electionSerializationFormat: 'vxf',
        shouldExportSampleBallots: !!features.EXPORT_SAMPLE_BALLOTS,
        shouldExportTestBallots: !!features.EXPORT_TEST_BALLOTS,
        shouldStoreElectionPackage: false,
      }
    );
    const configureResult = await configureFromElectionPackageFile({
      store,
      logger: Logger.from(logger, () => Promise.resolve('system')),
      packagePath: output.electionPackageScratchPath,
      successMessage: `Configured VxAdmin with the election package built from election definition ${electionId}.`,
      onConfigured: () =>
        store.electionDefinition.completeElectionPackage(electionId, {
          ballotHash: output.electionDefinition.ballotHash,
          officialBallotsPath: output.officialBallotsPath,
          sampleBallotsPath: output.sampleBallotsPath,
          testBallotsPath: output.testBallotsPath,
        }),
    });
    if (configureResult.isErr()) {
      throw new Error(
        `VxAdmin could not be configured with the election package (${configureResult.err().type}).`
      );
    }
    logger.log(LogEventId.ElectionDefinitionElectionPackageBuilt, 'system', {
      message: `Built the election package for election definition ${electionId}.`,
      disposition: 'success',
    });
  } catch (error) {
    const message = extractErrorMessage(error);
    if (
      store.electionDefinition.getElectionPackage(electionId)?.status !==
      'building'
    ) {
      return;
    }
    try {
      await rm(join(store.getElectionDefinitionFilesPath(), electionId), {
        recursive: true,
        force: true,
      });
    } finally {
      store.electionDefinition.failElectionPackage(
        electionId,
        BUILD_FAILED_ERROR
      );
      logger.log(LogEventId.ElectionDefinitionElectionPackageBuilt, 'system', {
        message: `Error building the election package for election definition ${electionId}: ${message}`,
        disposition: 'failure',
      });
    }
  } finally {
    if (scratchPath) {
      await rm(scratchPath, { recursive: true, force: true });
    }
  }
}

/**
 * Fails election package builds a previous VxAdmin process left running,
 * since builds run in-process, and deletes the files they left behind.
 */
export async function failInterruptedElectionPackageBuilds({
  store,
  logger,
}: {
  store: Store;
  logger: BaseLogger;
}): Promise<void> {
  await rm(store.getElectionDefinitionScratchPath(), {
    recursive: true,
    force: true,
  });
  const error =
    'VxAdmin restarted before finalizing finished. Finalize the election again to retry.';
  for (const electionId of store.electionDefinition.failInterruptedElectionPackages(
    error
  )) {
    await rm(join(store.getElectionDefinitionFilesPath(), electionId), {
      recursive: true,
      force: true,
    });
    logger.log(LogEventId.ElectionDefinitionElectionPackageBuilt, 'system', {
      message: `Error building the election package for election definition ${electionId}: ${error}`,
      disposition: 'failure',
    });
  }
}
