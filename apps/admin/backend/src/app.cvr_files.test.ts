/* oxlint-disable no-param-reassign */
import { afterEach, beforeEach, describe, expect, test, vi } from 'vitest';
import { Buffer } from 'node:buffer';
import { err, ok, assert } from '@votingworks/basics';
import {
  electionGridLayoutNewHampshireTestBallotFixtures,
  electionTwoPartyPrimaryFixtures,
  makeTemporaryDirectory,
} from '@votingworks/fixtures';
import { LogEventId } from '@votingworks/logging';
import {
  type CVR,
  CVR as CVRType,
  CastVoteRecordExportFileName,
  DEV_MACHINE_ID,
} from '@votingworks/types';
import path, { basename } from 'node:path';
import {
  BooleanEnvironmentVariableName,
  SCANNER_RESULTS_FOLDER,
  generateCastVoteRecordExportDirectoryName,
  getFeatureFlagMock,
} from '@votingworks/utils';
import {
  authenticateArtifactUsingSignatureFile,
  mockSigningMachineCertFields,
} from '@votingworks/auth';
import {
  combineImageAndLayoutHashes,
  getImageHash,
  getLayoutHash,
  readCastVoteRecordExportMetadata,
} from '@votingworks/backend';
import {
  type CastVoteRecordExportModifications,
  modifyCastVoteRecordExport,
} from '@votingworks/backend/test-utils';
import { type MockFileTree, writeMockFileTree } from '@votingworks/usb-drive';
import {
  attachUsbDrive,
  buildTestEnvironment,
  configureMachine,
  devsdb,
  mockCastVoteRecordFileTree,
  mockElectionManagerAuth,
} from '../test/app.ts';
import {
  type ListCastVoteRecordExportsInDirectory,
  listCastVoteRecordExportsInDirectory,
} from './cast_vote_records.ts';
import type { CastVoteRecordFileMetadata, CvrFileImportInfo } from './types.ts';
import { getCardCounts } from './reports/report_data.ts';

const electionTwoPartyPrimaryDefinition =
  electionTwoPartyPrimaryFixtures.readElectionDefinition();

vi.setConfig({
  testTimeout: 60_000,
});

vi.mock(import('@votingworks/auth'), async (importActual) => ({
  ...(await importActual()),
  authenticateArtifactUsingSignatureFile: vi.fn(),
}));

// mock SKIP_CVR_BALLOT_HASH_CHECK to allow us to use old cvr fixtures
const featureFlagMock = getFeatureFlagMock();
vi.mock(import('@votingworks/utils'), async (importActual) => ({
  ...(await importActual()),
  isFeatureFlagEnabled: (flag: BooleanEnvironmentVariableName) =>
    featureFlagMock.isEnabled(flag),
}));

beforeEach(() => {
  vi.clearAllMocks();
  vi.mocked(authenticateArtifactUsingSignatureFile).mockResolvedValue(
    ok(mockSigningMachineCertFields({ component: 'central-scan' }))
  );
  featureFlagMock.enableFeatureFlag(
    BooleanEnvironmentVariableName.SKIP_CVR_BALLOT_HASH_CHECK
  );
});

afterEach(() => {
  featureFlagMock.resetFeatureFlags();
});

const electionDefinition =
  electionGridLayoutNewHampshireTestBallotFixtures.readElectionDefinition();
const { castVoteRecordExport } =
  electionGridLayoutNewHampshireTestBallotFixtures;

async function getOfficialReportPath(): Promise<string> {
  return await modifyCastVoteRecordExport(
    castVoteRecordExport.asDirectoryPath(),
    {
      castVoteRecordReportMetadataModifier: (castVoteRecordReportMetadata) => ({
        ...castVoteRecordReportMetadata,
        OtherReportType: undefined,
        ReportType: [CVRType.ReportType.OriginatingDeviceExport],
      }),
      numCastVoteRecordsToKeep: 10,
    }
  );
}

test('happy path - mock election flow', async () => {
  const { apiClient, auth, logger, usbPlatform } = buildTestEnvironment();
  await configureMachine(apiClient, auth, electionDefinition);
  mockElectionManagerAuth(auth, electionDefinition.election);

  // initially, no files or cast vote records
  expect(await apiClient.getCastVoteRecordFiles()).toHaveLength(0);
  expect(await apiClient.getCastVoteRecordFileMode()).toEqual('unlocked');
  expect(await apiClient.getTotalBallotCount()).toEqual(0);
  expect(await apiClient.listCastVoteRecordFilesOnUsb()).toEqual([]);
  expect(logger.log).toHaveBeenLastCalledWith(
    LogEventId.ListCastVoteRecordExportsOnUsbDrive,
    'election_manager',
    {
      disposition: 'failure',
      message: 'Error listing cast vote record exports on USB drive.',
      reason: 'no-usb-drive',
    }
  );

  // insert a USB drive
  const testExportDirectoryName = 'TEST__machine_0000__2022-09-24_18-00-00';
  // The timestamp that the CVR fixtures were generated at
  const expectedExportTimestamp = (
    await readCastVoteRecordExportMetadata(
      castVoteRecordExport.asDirectoryPath()
    )
  ).unsafeUnwrap().castVoteRecordReportMetadata.GeneratedDate;

  await attachUsbDrive(
    apiClient,
    usbPlatform,
    mockCastVoteRecordFileTree(electionDefinition, {
      [testExportDirectoryName]: castVoteRecordExport.asDirectoryPath(),
    })
  );
  const availableCastVoteRecordFiles =
    await apiClient.listCastVoteRecordFilesOnUsb();
  expect(availableCastVoteRecordFiles).toMatchObject([
    expect.objectContaining<Partial<CastVoteRecordFileMetadata>>({
      name: testExportDirectoryName,
      cvrCount: 184,
      exportTimestamp: new Date(expectedExportTimestamp),
      isTestModeResults: true,
      scannerIds: [DEV_MACHINE_ID],
      pollingPlaceIds: expect.toSatisfy((ids) => ids.length === 1),
    }),
  ]);
  expect(logger.log).toHaveBeenLastCalledWith(
    LogEventId.ListCastVoteRecordExportsOnUsbDrive,
    'election_manager',
    {
      disposition: 'success',
      message: 'Found 1 cast vote record export(s) on USB drive.',
    }
  );

  // add a file
  let exportDirectoryPath = availableCastVoteRecordFiles[0]!.path;
  const { pollingPlaceIds } = availableCastVoteRecordFiles[0]!;
  const addTestFileResult = await apiClient.addCastVoteRecordFile({
    path: exportDirectoryPath,
  });
  addTestFileResult.unsafeUnwrap();
  expect(addTestFileResult.ok()).toMatchObject<Omit<CvrFileImportInfo, 'id'>>({
    wasExistingFile: false,
    exportedTimestamp: expectedExportTimestamp,
    alreadyPresent: 0,
    newlyAdded: 184,
    fileMode: 'test',
    fileName: testExportDirectoryName,
  });
  expect(logger.log).toHaveBeenLastCalledWith(
    LogEventId.ImportCastVoteRecordsComplete,
    'election_manager',
    {
      disposition: 'success',
      message: 'Successfully imported 184 cast vote record(s).',
      exportDirectoryPath,
    }
  );

  usbPlatform.removeDrive(devsdb);

  // file and cast vote records should now be present
  expect(await apiClient.getCastVoteRecordFiles()).toEqual([
    expect.objectContaining({
      exportTimestamp: expectedExportTimestamp,
      filename: testExportDirectoryName,
      numCvrsImported: 184,
      pollingPlaceIds,
      precinctIds: ['town-id-00701-precinct-id-default'],
      scannerIds: [DEV_MACHINE_ID],
    }),
  ]);
  expect(await apiClient.getCastVoteRecordFileMode()).toEqual('test');
  expect(await apiClient.getTotalBallotCount()).toEqual(184);

  // check write-in records were created
  expect(await apiClient.getBallotAdjudicationQueue()).toHaveLength(62);

  // check scanner batches
  expect(await apiClient.getScannerBatches()).toEqual([
    expect.objectContaining({
      batchId: '9af15b336e',
      label: '9af15b336e',
      scannerId: DEV_MACHINE_ID,
    }),
  ]);

  // remove CVR files, expect clear state
  await apiClient.clearCastVoteRecordFiles();
  expect(await apiClient.getCastVoteRecordFiles()).toHaveLength(0);
  expect(await apiClient.getTotalBallotCount()).toEqual(0);

  expect(await apiClient.getCastVoteRecordFileMode()).toEqual('unlocked');

  const availableCastVoteRecordFiles3 =
    await apiClient.listCastVoteRecordFilesOnUsb();
  expect(availableCastVoteRecordFiles3).toMatchObject([]);

  // now try loading official CVR files, as if after L&A
  const officialExportDirectoryName = 'machine_0000__2022-09-24_18-00-00';
  const officialExportTimestamp = expectedExportTimestamp;
  const officialReportDirectoryPath = await modifyCastVoteRecordExport(
    castVoteRecordExport.asDirectoryPath(),
    {
      castVoteRecordReportMetadataModifier: (castVoteRecordReportMetadata) => ({
        ...castVoteRecordReportMetadata,
        OtherReportType: undefined,
        ReportType: [CVRType.ReportType.OriginatingDeviceExport],
      }),
    }
  );
  usbPlatform.replaceDriveData(
    devsdb,
    mockCastVoteRecordFileTree(electionDefinition, {
      [officialExportDirectoryName]: officialReportDirectoryPath,
    })
  );
  usbPlatform.insertDrive(devsdb);
  const availableCastVoteRecordFiles2 =
    await apiClient.listCastVoteRecordFilesOnUsb();
  expect(availableCastVoteRecordFiles2).toMatchObject([
    expect.objectContaining({
      name: officialExportDirectoryName,
      cvrCount: 184,
      exportTimestamp: new Date(officialExportTimestamp),
      isTestModeResults: false,
      scannerIds: [DEV_MACHINE_ID],
    }),
  ]);
  expect(logger.log).toHaveBeenLastCalledWith(
    LogEventId.ListCastVoteRecordExportsOnUsbDrive,
    'election_manager',
    {
      disposition: 'success',
      message: 'Found 1 cast vote record export(s) on USB drive.',
    }
  );

  exportDirectoryPath = availableCastVoteRecordFiles2[0]!.path;
  (
    await apiClient.addCastVoteRecordFile({
      path: exportDirectoryPath,
    })
  ).unsafeUnwrap();
  expect(logger.log).toHaveBeenLastCalledWith(
    LogEventId.ImportCastVoteRecordsComplete,
    'election_manager',
    {
      disposition: 'success',
      message: 'Successfully imported 184 cast vote record(s).',
      exportDirectoryPath,
    }
  );

  usbPlatform.removeDrive(devsdb);

  expect(await apiClient.getCastVoteRecordFiles()).toHaveLength(1);
  expect(await apiClient.getTotalBallotCount()).toEqual(184);
  expect(await apiClient.getCastVoteRecordFileMode()).toEqual('official');
});

test('adding a file with BMD cast vote records', async () => {
  const { apiClient, auth } = buildTestEnvironment();
  await configureMachine(apiClient, auth, electionTwoPartyPrimaryDefinition);
  mockElectionManagerAuth(auth, electionTwoPartyPrimaryDefinition.election);

  const cvrImportInfo = (
    await apiClient.addCastVoteRecordFile({
      path: electionTwoPartyPrimaryFixtures.castVoteRecordExport.asDirectoryPath(),
    })
  ).unsafeUnwrap();
  expect(cvrImportInfo).toMatchObject({
    wasExistingFile: false,
    alreadyPresent: 0,
    newlyAdded: 112,
    fileMode: 'test',
  });

  // should now be able to retrieve the file
  expect(await apiClient.getCastVoteRecordFiles()).toEqual([
    expect.objectContaining({
      numCvrsImported: 112,
      precinctIds: ['precinct-1', 'precinct-2'],
      scannerIds: [DEV_MACHINE_ID],
    }),
  ]);
  expect(await apiClient.getCastVoteRecordFileMode()).toEqual('test');
  expect(await apiClient.getTotalBallotCount()).toEqual(112);

  // check that write-in records were added
  expect(await apiClient.getBallotAdjudicationQueue()).toHaveLength(40);
});

test('adding multi-page BMD cast vote records', async () => {
  const { apiClient, auth, workspace } = buildTestEnvironment();
  await configureMachine(apiClient, auth, electionTwoPartyPrimaryDefinition);
  mockElectionManagerAuth(auth, electionTwoPartyPrimaryDefinition.election);

  const page1ContestIds = ['best-animal-mammal', 'zoo-council-mammal'];
  const page2ContestIds = ['new-zoo-either', 'new-zoo-pick', 'fishing'];

  // Split 2 existing BMD records into simulated multi-page ballot pages.
  // Each record gets a BallotSheetId and a subset of contest results.
  let callCount = 0;
  const modifiedExportPath = await modifyCastVoteRecordExport(
    electionTwoPartyPrimaryFixtures.castVoteRecordExport.asDirectoryPath(),
    {
      numCastVoteRecordsToKeep: 2,
      castVoteRecordModifier: (cvr) => {
        callCount += 1;
        const isPage1 = callCount === 1;
        const contestIds = isPage1 ? page1ContestIds : page2ContestIds;
        const snapshot = cvr.CVRSnapshot[0];
        assert(snapshot !== undefined);
        return {
          ...cvr,
          BallotStyleId: '1M',
          BallotStyleUnitId: 'precinct-1',
          PartyIds: ['0'],
          BallotSheetId: isPage1 ? '1' : '2',
          CVRSnapshot: [
            {
              ...snapshot,
              CVRContest: snapshot.CVRContest.filter((c) =>
                contestIds.includes(c.ContestId)
              ),
            },
          ],
        };
      },
    }
  );

  const cvrImportInfo = (
    await apiClient.addCastVoteRecordFile({ path: modifiedExportPath })
  ).unsafeUnwrap();
  expect(cvrImportInfo).toMatchObject({
    wasExistingFile: false,
    alreadyPresent: 0,
    newlyAdded: 2,
    fileMode: 'test',
  });

  // Total ballot count should be 1 since only page 1 (bmd[0]) counts as a ballot
  expect(await apiClient.getTotalBallotCount()).toEqual(1);

  // Card counts should reflect multi-page BMD: one record per page
  const [cardCounts] = getCardCounts(workspace.store, {
    filter: {},
    groupBy: {},
  });
  expect(cardCounts).toMatchObject({
    bmd: [1, 1],
    hmpb: [],
  });
});

test('handles duplicate exports', async () => {
  const { apiClient, auth, logger } = buildTestEnvironment();
  await configureMachine(apiClient, auth, electionDefinition);
  mockElectionManagerAuth(auth, electionDefinition.election);

  // initially, no files
  expect(await apiClient.getCastVoteRecordFiles()).toEqual([]);

  const exportDirectoryPath = castVoteRecordExport.asDirectoryPath();

  // add file once
  (
    await apiClient.addCastVoteRecordFile({
      path: exportDirectoryPath,
    })
  ).assertOk('expected to load cast vote record report successfully');

  // try adding duplicate file
  const cvrImportInfo = (
    await apiClient.addCastVoteRecordFile({
      path: exportDirectoryPath,
    })
  ).unsafeUnwrap();
  expect(cvrImportInfo).toMatchObject({
    wasExistingFile: true,
    alreadyPresent: 184,
    newlyAdded: 0,
    fileMode: 'test',
    fileName: basename(exportDirectoryPath),
  });
  expect(await apiClient.getCastVoteRecordFiles()).toHaveLength(1);
  expect(await apiClient.getTotalBallotCount()).toEqual(184);
  expect(logger.log).toHaveBeenLastCalledWith(
    LogEventId.ImportCastVoteRecordsComplete,
    'election_manager',
    {
      disposition: 'success',
      message:
        'Successfully imported 0 cast vote record(s). Ignored 184 duplicate(s).',
      exportDirectoryPath,
    }
  );
});

test('handles file with previously added entries by adding only the new entries', async () => {
  const { apiClient, auth } = buildTestEnvironment();
  await configureMachine(apiClient, auth, electionDefinition);
  mockElectionManagerAuth(auth, electionDefinition.election);

  const initialReportDirectoryPath = await modifyCastVoteRecordExport(
    castVoteRecordExport.asDirectoryPath(),
    { numCastVoteRecordsToKeep: 10 }
  );
  // add file
  const initialImportInfo = (
    await apiClient.addCastVoteRecordFile({
      path: initialReportDirectoryPath,
    })
  ).assertOk('expected to load cast vote record report successfully');
  expect(await apiClient.getCastVoteRecordFiles()).toEqual([
    expect.objectContaining({ id: initialImportInfo.id, numCvrsImported: 10 }),
  ]);
  expect(await apiClient.getCvrCountsByPollingPlace()).toEqual([
    { pollingPlaceId: expect.any(String), cvrCount: 10 },
  ]);
  expect(
    await apiClient.getNumCvrsNotInOtherCvrFiles({
      fileId: initialImportInfo.id,
    })
  ).toEqual(10);
  expect(await apiClient.getTotalBallotCount()).toEqual(10);

  // create file that is duplicate but with new entries
  const laterReportDirectoryPath = await modifyCastVoteRecordExport(
    castVoteRecordExport.asDirectoryPath(),
    { numCastVoteRecordsToKeep: 20 }
  );
  const cvrImportInfo = (
    await apiClient.addCastVoteRecordFile({
      path: laterReportDirectoryPath,
    })
  ).unsafeUnwrap();
  expect(cvrImportInfo).toMatchObject({
    wasExistingFile: false,
    newlyAdded: 10,
    alreadyPresent: 10,
    fileMode: 'test',
    fileName: basename(laterReportDirectoryPath),
  });
  expect(await apiClient.getCastVoteRecordFiles()).toEqual(
    expect.arrayContaining([
      expect.objectContaining({
        id: initialImportInfo.id,
        numCvrsImported: 10,
      }),
      expect.objectContaining({ id: cvrImportInfo.id, numCvrsImported: 20 }),
    ])
  );
  expect(await apiClient.getCvrCountsByPollingPlace()).toEqual([
    { pollingPlaceId: expect.any(String), cvrCount: 20 },
  ]);
  expect(
    await apiClient.getNumCvrsNotInOtherCvrFiles({
      fileId: initialImportInfo.id,
    })
  ).toEqual(0);
  expect(
    await apiClient.getNumCvrsNotInOtherCvrFiles({ fileId: cvrImportInfo.id })
  ).toEqual(10);
  expect(await apiClient.getTotalBallotCount()).toEqual(20);

  await apiClient.deleteCvrFile({ fileId: initialImportInfo.id });
  expect(await apiClient.getCastVoteRecordFiles()).toEqual([
    expect.objectContaining({ id: cvrImportInfo.id, numCvrsImported: 20 }),
  ]);
  expect(await apiClient.getCvrCountsByPollingPlace()).toEqual([
    { pollingPlaceId: expect.any(String), cvrCount: 20 },
  ]);
  expect(
    await apiClient.getNumCvrsNotInOtherCvrFiles({ fileId: cvrImportInfo.id })
  ).toEqual(20);
  expect(await apiClient.getTotalBallotCount()).toEqual(20);
});

test(
  'handles an export that is not a perfect duplicate of another export ' +
    'but ultimately does not contain any new cast vote records',
  async () => {
    const { apiClient, auth } = buildTestEnvironment();
    await configureMachine(apiClient, auth, electionDefinition);
    mockElectionManagerAuth(auth, electionDefinition.election);

    const export1DirectoryPath = await modifyCastVoteRecordExport(
      castVoteRecordExport.asDirectoryPath(),
      { numCastVoteRecordsToKeep: 10 }
    );
    const export2DirectoryPath = await modifyCastVoteRecordExport(
      castVoteRecordExport.asDirectoryPath(),
      {
        castVoteRecordReportMetadataModifier: (
          castVoteRecordReportMetadata
        ) => {
          const modifiedGeneratedDate = new Date(
            castVoteRecordReportMetadata.GeneratedDate
          );
          modifiedGeneratedDate.setMinutes(
            modifiedGeneratedDate.getMinutes() + 10
          );
          return {
            ...castVoteRecordReportMetadata,
            GeneratedDate: modifiedGeneratedDate.toISOString(),
          };
        },
        numCastVoteRecordsToKeep: 10,
      }
    );

    expect(
      await apiClient.addCastVoteRecordFile({ path: export1DirectoryPath })
    ).toEqual(
      ok(
        expect.objectContaining({
          alreadyPresent: 0,
          fileMode: 'test',
          fileName: basename(export1DirectoryPath),
          newlyAdded: 10,
          wasExistingFile: false,
        })
      )
    );
    expect(
      await apiClient.addCastVoteRecordFile({ path: export2DirectoryPath })
    ).toEqual(
      ok(
        expect.objectContaining({
          alreadyPresent: 10,
          fileMode: 'test',
          fileName: basename(export2DirectoryPath),
          newlyAdded: 0,
          wasExistingFile: false,
        })
      )
    );

    // Ensure that the second export is returned when retrieving exports, even though no new cast
    // vote records were added because of it
    const castVoteRecordExports = await apiClient.getCastVoteRecordFiles();
    expect(castVoteRecordExports).toHaveLength(2);
  }
);

test('error if path to report is not valid', async () => {
  const { apiClient, auth, logger } = buildTestEnvironment();

  await configureMachine(apiClient, auth, electionDefinition);
  mockElectionManagerAuth(auth, electionDefinition.election);

  const addNonExistentFileResult = await apiClient.addCastVoteRecordFile({
    path: '/tmp/does-not-exist',
  });
  expect(addNonExistentFileResult.err()).toEqual({
    type: 'metadata-file-not-found',
  });
  expect(logger.log).toHaveBeenLastCalledWith(
    LogEventId.ImportCastVoteRecordsComplete,
    'election_manager',
    {
      disposition: 'failure',
      message: 'Error importing cast vote records.',
      exportDirectoryPath: '/tmp/does-not-exist',
      errorDetails: expect.stringContaining('metadata-file-not-found'),
    }
  );

  expect(await apiClient.getCastVoteRecordFiles()).toHaveLength(0);
  expect(await apiClient.getTotalBallotCount()).toEqual(0);
});

test('cast vote records authentication error', async () => {
  const { apiClient, auth, logger } = buildTestEnvironment();
  await configureMachine(apiClient, auth, electionDefinition);
  mockElectionManagerAuth(auth, electionDefinition.election);

  vi.mocked(authenticateArtifactUsingSignatureFile).mockResolvedValue(
    err(new Error('Whoa!'))
  );

  const exportDirectoryPath = castVoteRecordExport.asDirectoryPath();
  const result = await apiClient.addCastVoteRecordFile({
    path: exportDirectoryPath,
  });
  expect(result).toEqual(
    err({
      type: 'authentication-error',
      details: 'Whoa!',
    })
  );
  expect(logger.log).toHaveBeenLastCalledWith(
    LogEventId.ImportCastVoteRecordsComplete,
    'election_manager',
    {
      disposition: 'failure',
      message: 'Error importing cast vote records.',
      exportDirectoryPath,
      errorDetails: expect.stringContaining('authentication-error'),
    }
  );
  expect(await apiClient.getCastVoteRecordFiles()).toHaveLength(0);
  expect(await apiClient.getTotalBallotCount()).toEqual(0);
});

test('cast vote records authentication error ignored if SKIP_CAST_VOTE_RECORDS_AUTHENTICATION is enabled', async () => {
  const { apiClient, auth } = buildTestEnvironment();
  await configureMachine(apiClient, auth, electionDefinition);
  mockElectionManagerAuth(auth, electionDefinition.election);

  vi.mocked(authenticateArtifactUsingSignatureFile).mockResolvedValue(
    err(new Error('Whoa!'))
  );
  featureFlagMock.enableFeatureFlag(
    BooleanEnvironmentVariableName.SKIP_CAST_VOTE_RECORDS_AUTHENTICATION
  );

  const result = await apiClient.addCastVoteRecordFile({
    path: castVoteRecordExport.asDirectoryPath(),
  });
  expect(result).toEqual(ok(expect.anything()));
});

test('error if report metadata is not parseable', async () => {
  const { apiClient, auth } = buildTestEnvironment();

  await configureMachine(apiClient, auth, electionDefinition);
  mockElectionManagerAuth(auth, electionDefinition.election);

  const reportDirectoryPath = await modifyCastVoteRecordExport(
    castVoteRecordExport.asDirectoryPath(),
    {
      castVoteRecordReportMetadataModifier: (castVoteRecordReportMetadata) => ({
        ...castVoteRecordReportMetadata,
        ReportType: ['not-a-report-type' as CVRType.ReportType],
      }),
    }
  );

  const result = await apiClient.addCastVoteRecordFile({
    path: reportDirectoryPath,
  });

  expect(result.err()).toMatchObject({
    type: 'metadata-file-parse-error',
  });

  expect(await apiClient.getCastVoteRecordFiles()).toHaveLength(0);
  expect(await apiClient.getTotalBallotCount()).toEqual(0);
});

test('error if adding test report while in official mode', async () => {
  const { apiClient, auth } = buildTestEnvironment();

  await configureMachine(apiClient, auth, electionDefinition);
  mockElectionManagerAuth(auth, electionDefinition.election);

  (
    await apiClient.addCastVoteRecordFile({
      path: await getOfficialReportPath(),
    })
  ).assertOk('expected to load cast vote record report successfully');

  const addTestReportResult = await apiClient.addCastVoteRecordFile({
    path: castVoteRecordExport.asDirectoryPath(),
  });

  expect(addTestReportResult.isErr()).toBeTruthy();
  expect(addTestReportResult.err()).toMatchObject({
    type: 'invalid-mode',
  });
});

test('error if adding official report while in test mode', async () => {
  const { apiClient, auth } = buildTestEnvironment();
  await configureMachine(apiClient, auth, electionDefinition);
  mockElectionManagerAuth(auth, electionDefinition.election);

  (
    await apiClient.addCastVoteRecordFile({
      path: castVoteRecordExport.asDirectoryPath(),
    })
  ).assertOk('expected to load cast vote record report successfully');

  const addOfficialReportResult = await apiClient.addCastVoteRecordFile({
    path: await getOfficialReportPath(),
  });

  expect(addOfficialReportResult.isErr()).toBeTruthy();
  expect(addOfficialReportResult.err()).toMatchObject({
    type: 'invalid-mode',
  });
});

test('error if a cast vote record not parseable', async () => {
  const { apiClient, auth } = buildTestEnvironment();

  await configureMachine(apiClient, auth, electionDefinition);
  mockElectionManagerAuth(auth, electionDefinition.election);

  const reportDirectoryPath = await modifyCastVoteRecordExport(
    castVoteRecordExport.asDirectoryPath(),
    {
      castVoteRecordModifier: () => ({}) as unknown as CVR.CVR,
      numCastVoteRecordsToKeep: 10,
    }
  );

  const result = await apiClient.addCastVoteRecordFile({
    path: reportDirectoryPath,
  });

  expect(result.err()).toMatchObject({
    type: 'invalid-cast-vote-record',
    subType: 'parse-error',
  });

  expect(await apiClient.getCastVoteRecordFiles()).toHaveLength(0);
  expect(await apiClient.getTotalBallotCount()).toEqual(0);
});

test('error if a cast vote record is somehow invalid', async () => {
  featureFlagMock.disableFeatureFlag(
    BooleanEnvironmentVariableName.SKIP_CVR_BALLOT_HASH_CHECK
  );
  const { apiClient, auth } = buildTestEnvironment();

  await configureMachine(apiClient, auth, electionDefinition);
  mockElectionManagerAuth(auth, electionDefinition.election);

  const reportDirectoryPath = await modifyCastVoteRecordExport(
    castVoteRecordExport.asDirectoryPath(),
    {
      castVoteRecordModifier: (castVoteRecord) => ({
        ...castVoteRecord,
        ElectionId: 'wrong-election',
      }),
      numCastVoteRecordsToKeep: 10,
    }
  );

  const result = await apiClient.addCastVoteRecordFile({
    path: reportDirectoryPath,
  });

  expect(result.err()).toMatchObject({
    type: 'invalid-cast-vote-record',
    subType: 'election-mismatch',
  });

  expect(await apiClient.getCastVoteRecordFiles()).toHaveLength(0);
  expect(await apiClient.getTotalBallotCount()).toEqual(0);
});

test('error if cast vote records from different files share same ballot id but have different data', async () => {
  const { apiClient, auth } = buildTestEnvironment();

  await configureMachine(apiClient, auth, electionDefinition);
  mockElectionManagerAuth(auth, electionDefinition.election);

  (
    await apiClient.addCastVoteRecordFile({
      path: castVoteRecordExport.asDirectoryPath(),
    })
  ).assertOk('expected to load cast vote record report successfully');

  expect(await apiClient.getCastVoteRecordFiles()).toHaveLength(1);
  expect(await apiClient.getTotalBallotCount()).toEqual(184);

  const reportDirectoryPath = await modifyCastVoteRecordExport(
    castVoteRecordExport.asDirectoryPath(),
    {
      castVoteRecordModifier: (castVoteRecord) => ({
        ...castVoteRecord,
        BallotSheetId: '2',
      }),
      numCastVoteRecordsToKeep: 10,
    }
  );

  const result = await apiClient.addCastVoteRecordFile({
    path: reportDirectoryPath,
  });

  expect(result.err()).toMatchObject({
    type: 'ballot-id-already-exists-with-different-data',
  });

  expect(await apiClient.getCastVoteRecordFiles()).toHaveLength(1);
  expect(await apiClient.getTotalBallotCount()).toEqual(184);
});

test('specifying path to metadata file instead of path to export directory (for manual file selection)', async () => {
  const { apiClient, auth } = buildTestEnvironment();
  await configureMachine(apiClient, auth, electionDefinition);
  mockElectionManagerAuth(auth, electionDefinition.election);

  const importResult = await apiClient.addCastVoteRecordFile({
    path: path.join(
      castVoteRecordExport.asDirectoryPath(),
      CastVoteRecordExportFileName.METADATA
    ),
  });
  expect(importResult).toEqual(ok(expect.anything()));
});

test.each<{
  description: string;
  setupFn?: () => void;
  modifications: CastVoteRecordExportModifications;
  expectedErrorSubType: string;
}>([
  {
    description: 'mismatched election',
    setupFn: () => {
      featureFlagMock.disableFeatureFlag(
        BooleanEnvironmentVariableName.SKIP_CVR_BALLOT_HASH_CHECK
      );
    },
    modifications: {
      castVoteRecordModifier: (castVoteRecord) => ({
        ...castVoteRecord,
        ElectionId: 'mismatched-ballot-hash',
      }),
      numCastVoteRecordsToKeep: 1,
    },
    expectedErrorSubType: 'election-mismatch',
  },
  {
    description: 'non-existent precinct',
    modifications: {
      castVoteRecordModifier: (castVoteRecord) => ({
        ...castVoteRecord,
        BallotStyleUnitId: 'non-existent-precinct-id',
      }),
      numCastVoteRecordsToKeep: 1,
    },
    expectedErrorSubType: 'precinct-not-found',
  },
  {
    description: 'non-existent ballot style',
    modifications: {
      castVoteRecordModifier: (castVoteRecord) => ({
        ...castVoteRecord,
        BallotStyleId: 'non-existent-ballot-style-id',
      }),
      numCastVoteRecordsToKeep: 1,
    },
    expectedErrorSubType: 'ballot-style-not-found',
  },
  {
    description: 'non-existent contest',
    modifications: {
      castVoteRecordModifier: (castVoteRecord) => {
        castVoteRecord.CVRSnapshot[0]!.CVRContest[0]!.ContestId =
          'non-existent-contest-id';
        return castVoteRecord;
      },
      numCastVoteRecordsToKeep: 1,
    },
    expectedErrorSubType: 'contest-not-found',
  },
  {
    description: 'incorrect image hash',
    modifications: {
      castVoteRecordModifier: (castVoteRecord) => {
        if (castVoteRecord.BallotImage) {
          const ballotImage = castVoteRecord.BallotImage[0]!;
          ballotImage.Hash!.Value = combineImageAndLayoutHashes(
            'badhash',
            getLayoutHash(ballotImage)
          );
        }
        return castVoteRecord;
      },
      numCastVoteRecordsToKeep: 10,
    },
    expectedErrorSubType: 'incorrect-image-hash',
  },
  {
    description: 'incorrect layout file hash',
    modifications: {
      castVoteRecordModifier: (castVoteRecord) => {
        if (castVoteRecord.BallotImage) {
          const ballotImage = castVoteRecord.BallotImage[0]!;
          ballotImage.Hash!.Value = combineImageAndLayoutHashes(
            getImageHash(ballotImage),
            'badhash'
          );
        }
        return castVoteRecord;
      },
      numCastVoteRecordsToKeep: 10,
    },
    expectedErrorSubType: 'incorrect-layout-file-hash',
  },
])(
  'invalid cast vote record - $description',
  async ({ setupFn, modifications, expectedErrorSubType }) => {
    const { apiClient, auth } = buildTestEnvironment();
    await configureMachine(apiClient, auth, electionDefinition);
    mockElectionManagerAuth(auth, electionDefinition.election);

    setupFn?.();
    const exportDirectoryPath = await modifyCastVoteRecordExport(
      castVoteRecordExport.asDirectoryPath(),
      modifications
    );

    expect(
      await apiClient.addCastVoteRecordFile({ path: exportDirectoryPath })
    ).toEqual(
      err({
        type: 'invalid-cast-vote-record',
        subType: expectedErrorSubType,
        index: expect.any(Number),
      })
    );
  }
);

test.each<{
  description: string;
  buildMockFileTree: () => MockFileTree;
  expectedResult: ListCastVoteRecordExportsInDirectory;
}>([
  {
    description: 'empty directory',
    buildMockFileTree: () => ({}),
    expectedResult: ok([]),
  },
  {
    description: 'file where there should be a directory',
    buildMockFileTree: () => ({
      [SCANNER_RESULTS_FOLDER]: Buffer.of(),
    }),
    expectedResult: err('found-file-instead-of-directory'),
  },
  {
    description:
      "directories that aren't export directories and empty export directories",
    buildMockFileTree: () => {
      const emptyExportDirectoryName =
        generateCastVoteRecordExportDirectoryName({
          inTestMode: true,
          machineId: DEV_MACHINE_ID,
        });
      const exportDirectoryName = generateCastVoteRecordExportDirectoryName({
        inTestMode: true,
        machineId: '0001',
      });
      return {
        [SCANNER_RESULTS_FOLDER]: {
          'not-an-export-directory-name': {}, // Should be ignored
          [emptyExportDirectoryName]: {}, // Should be ignored
          [exportDirectoryName]: castVoteRecordExport.asDirectoryPath(),
        },
      };
    },
    expectedResult: ok([
      expect.objectContaining({ name: expect.stringContaining('0001') }),
    ]),
  },
])(
  'listCastVoteRecordExportsInDirectory - $description',
  async ({ buildMockFileTree, expectedResult }) => {
    const { apiClient, auth } = buildTestEnvironment();
    await configureMachine(apiClient, auth, electionDefinition);
    mockElectionManagerAuth(auth, electionDefinition.election);

    const directory = makeTemporaryDirectory();
    writeMockFileTree(directory, buildMockFileTree());

    expect(
      await listCastVoteRecordExportsInDirectory(
        path.join(directory, SCANNER_RESULTS_FOLDER)
      )
    ).toEqual(expectedResult);
  }
);

describe('deleteCvrFile', () => {
  test('logs successful deletions', async () => {
    const { apiClient, auth, logger } = buildTestEnvironment();
    await configureMachine(apiClient, auth, electionTwoPartyPrimaryDefinition);
    mockElectionManagerAuth(auth, electionTwoPartyPrimaryDefinition.election);

    const fixtures = electionTwoPartyPrimaryFixtures;
    const exportPath = fixtures.castVoteRecordExport.asDirectoryPath();

    const res = await apiClient.addCastVoteRecordFile({ path: exportPath });
    const cvrImport = res.unsafeUnwrap();

    await apiClient.deleteCvrFile({ fileId: cvrImport.id });

    expect(logger.log).toHaveBeenCalledWith(
      LogEventId.DeleteCvrFileInit,
      'election_manager',
      { message: expect.stringContaining(cvrImport.id) }
    );

    expect(logger.log).toHaveBeenCalledWith(
      LogEventId.DeleteCvrFileComplete,
      'election_manager',
      expect.objectContaining({
        disposition: 'success',
        message: expect.stringContaining(cvrImport.fileName),
      })
    );

    expect(await apiClient.getCastVoteRecordFiles()).toEqual([]);
  });

  test('logs failed deletions', async () => {
    const { apiClient, auth, logger } = buildTestEnvironment();
    await configureMachine(apiClient, auth, electionTwoPartyPrimaryDefinition);
    mockElectionManagerAuth(auth, electionTwoPartyPrimaryDefinition.election);

    const fixtures = electionTwoPartyPrimaryFixtures;
    const exportPath = fixtures.castVoteRecordExport.asDirectoryPath();

    const res = await apiClient.addCastVoteRecordFile({ path: exportPath });
    const cvrImport = res.unsafeUnwrap();

    await apiClient.deleteCvrFile({ fileId: 'non-existent' });

    expect(logger.log).toHaveBeenCalledWith(
      LogEventId.DeleteCvrFileInit,
      'election_manager',
      { message: expect.stringContaining('non-existent') }
    );

    expect(logger.log).toHaveBeenCalledWith(
      LogEventId.DeleteCvrFileComplete,
      'election_manager',
      expect.objectContaining({
        disposition: 'failure',
        message: expect.stringContaining('non-existent'),
      })
    );

    expect(await apiClient.getCastVoteRecordFiles()).toEqual([
      expect.objectContaining({ id: cvrImport.id }),
    ]);
  });
});
