import { afterEach, beforeEach, expect, test, vi } from 'vitest';
import {
  electionCombinedBallotPrimaryFixtures,
  electionTwoPartyPrimaryFixtures,
  electionPrimaryPrecinctSplitsFixtures,
  readElectionGeneralDefinition,
} from '@votingworks/fixtures';
import {
  BooleanEnvironmentVariableName,
  buildManualResultsFixture,
  getFeatureFlagMock,
} from '@votingworks/utils';
import { HP_4001_PRINTER_CONFIG, renderToPdf } from '@votingworks/printing';
import { assertDefined, err, ok } from '@votingworks/basics';
import { pdfToText } from '@votingworks/backend';
import { LogEventId } from '@votingworks/logging';
import {
  DEFAULT_SYSTEM_SETTINGS,
  ElectionPackageFileName,
  LATEST_METADATA,
  type ElectionDefinitionWithData,
  type ElectionRegisteredVoterCounts,
  type ElectionRegisteredVoterCountsByParty,
  fromTotalRegisteredVoterCounts,
  hasSplits,
  type PrecinctWithSplitsRegisteredVoterCountsByParty,
  type RegisteredVoterCount,
} from '@votingworks/types';
import { suppressingConsoleOutput, zipFile } from '@votingworks/test-utils';
import {
  attachUsbDrive,
  buildTestEnvironment,
  countCertificationSignaturesInLastPrint,
  configureMachine,
  devsdb,
  mockElectionManagerAuth,
  mockSystemAdministratorAuth,
  saveTmpFile,
} from '../test/app.ts';
import { mockFileName } from '../test/csv.ts';
import { generateReportPath } from './util/filenames.ts';

const reportPrintedTime = new Date('2021-01-01T00:00:00.000');
beforeEach(() => {
  vi.setSystemTime(reportPrintedTime);
});

vi.mock(import('@votingworks/types'), async (importActual) => {
  const original = await importActual();
  return {
    ...original,
    formatElectionHashes: vi.fn().mockReturnValue('1111111-0000000'),
  };
});

const featureFlagMock = getFeatureFlagMock();
vi.mock(import('@votingworks/utils'), async (importActual) => ({
  ...(await importActual()),
  isFeatureFlagEnabled: (flag: BooleanEnvironmentVariableName) =>
    featureFlagMock.isEnabled(flag),
}));

vi.mock(import('@votingworks/printing'), async (importActual) => {
  const original = await importActual();
  return {
    ...original,
    renderToPdf: vi.fn(original.renderToPdf),
  } as unknown as typeof import('@votingworks/printing');
});

beforeEach(() => {
  featureFlagMock.enableFeatureFlag(
    BooleanEnvironmentVariableName.SKIP_CVR_BALLOT_HASH_CHECK
  );
  featureFlagMock.enableFeatureFlag(
    BooleanEnvironmentVariableName.SKIP_CAST_VOTE_RECORDS_AUTHENTICATION
  );
});

afterEach(() => {
  featureFlagMock.resetFeatureFlags();
});

async function configureWithRegisteredVoterCountsByParty(
  apiClient: ReturnType<typeof buildTestEnvironment>['apiClient'],
  electionDefinition: ElectionDefinitionWithData,
  registeredVoterCountsByParty: ElectionRegisteredVoterCountsByParty
): Promise<void> {
  const electionPackageBuffer = await zipFile({
    [ElectionPackageFileName.ELECTION]: electionDefinition.electionData,
    [ElectionPackageFileName.METADATA]: JSON.stringify(LATEST_METADATA),
    [ElectionPackageFileName.SYSTEM_SETTINGS]: JSON.stringify(
      DEFAULT_SYSTEM_SETTINGS
    ),
    [ElectionPackageFileName.APP_STRINGS]: JSON.stringify({}),
    [ElectionPackageFileName.REGISTERED_VOTER_COUNTS_BY_PARTY]: JSON.stringify(
      registeredVoterCountsByParty
    ),
  });
  (
    await apiClient.configure({
      electionFilePath: saveTmpFile(electionPackageBuffer),
    })
  ).unsafeUnwrap();
}

function partyCountsForEveryPrecinct(
  electionDefinition: ElectionDefinitionWithData
): ElectionRegisteredVoterCountsByParty {
  const { election } = electionDefinition;
  const count: RegisteredVoterCount = {
    total: 3,
    byParty: { [assertDefined(election.parties[0]).id]: 2 },
    nonpartisan: 1,
  };
  return Object.fromEntries(
    election.precincts.map((precinct) => [
      precinct.id,
      hasSplits(precinct)
        ? {
            splits: Object.fromEntries(
              precinct.splits.map((split) => [split.id, count])
            ),
          }
        : count,
    ])
  );
}

test('configure persists registered voter counts from election package', async () => {
  const electionDefinition =
    electionTwoPartyPrimaryFixtures.readElectionDefinition();
  const { apiClient, auth, workspace } = buildTestEnvironment();
  mockSystemAdministratorAuth(auth);

  const registeredVoterCounts: ElectionRegisteredVoterCounts = {
    'precinct-1': 500,
    'precinct-2': 400,
  };
  const electionPackageBuffer = await zipFile({
    [ElectionPackageFileName.ELECTION]: electionDefinition.electionData,
    [ElectionPackageFileName.METADATA]: JSON.stringify(LATEST_METADATA),
    [ElectionPackageFileName.SYSTEM_SETTINGS]: JSON.stringify(
      DEFAULT_SYSTEM_SETTINGS
    ),
    [ElectionPackageFileName.APP_STRINGS]: JSON.stringify({}),
    [ElectionPackageFileName.REGISTERED_VOTER_COUNTS]: JSON.stringify(
      registeredVoterCounts
    ),
  });
  const electionFilePath = saveTmpFile(electionPackageBuffer);
  const { electionId } = (
    await apiClient.configure({ electionFilePath })
  ).unsafeUnwrap();

  expect(workspace.store.getRegisteredVoterCounts(electionId)).toEqual(
    fromTotalRegisteredVoterCounts(registeredVoterCounts)
  );
});

test('configure persists registered voter counts by party from election package', async () => {
  const electionDefinition =
    electionPrimaryPrecinctSplitsFixtures.readElectionDefinition();
  const { apiClient, auth, workspace } = buildTestEnvironment();
  mockSystemAdministratorAuth(auth);

  const registeredVoterCountsByParty: ElectionRegisteredVoterCountsByParty = {
    'precinct-c1-w2': { total: 30, byParty: { 0: 10, 1: 15 }, nonpartisan: 5 },
    'precinct-c2': {
      splits: {
        'precinct-c2-split-1': { total: 20, byParty: { 0: 20, 1: 0 } },
        'precinct-c2-split-2': { total: 7 },
      },
    },
  };
  await configureWithRegisteredVoterCountsByParty(
    apiClient,
    electionDefinition,
    registeredVoterCountsByParty
  );

  expect(
    workspace.store.getRegisteredVoterCounts(
      assertDefined(workspace.store.getCurrentElectionId())
    )
  ).toEqual(registeredVoterCountsByParty);
});

test('configure without registered voter counts stores nothing', async () => {
  const electionDefinition =
    electionTwoPartyPrimaryFixtures.readElectionDefinition();
  const { apiClient, auth, workspace } = buildTestEnvironment();

  const electionId = await configureMachine(
    apiClient,
    auth,
    electionDefinition
  );

  expect(workspace.store.getRegisteredVoterCounts(electionId)).toBeUndefined();
});

test('voter turnout report preview, print, and export', async () => {
  const electionDefinition =
    electionTwoPartyPrimaryFixtures.readElectionDefinition();

  const { apiClient, auth, mockPrinterHandler, usbPlatform } =
    buildTestEnvironment();
  await configureMachine(apiClient, auth, electionDefinition, {
    registeredVoterCounts: {
      'precinct-1': 500,
      'precinct-2': 400,
    },
  });
  mockElectionManagerAuth(auth, electionDefinition.election);

  mockPrinterHandler.connectPrinter(HP_4001_PRINTER_CONFIG);
  await attachUsbDrive(apiClient, usbPlatform);

  const preview = await apiClient.getVoterTurnoutReportPreview();
  expect(preview.warning).toBeUndefined();
  await expect(preview.pdf).toMatchPdfSnapshot({
    failureThreshold: 0.0001,
    customSnapshotIdentifier: 'voter-turnout-report',
  });

  await apiClient.printVoterTurnoutReport();
  const printPath = mockPrinterHandler.getLastPrintPath();
  expect(printPath).toBeDefined();
  await expect(printPath).toMatchPdfSnapshot({
    failureThreshold: 0.0001,
    customSnapshotIdentifier: 'voter-turnout-report',
  });

  const filename = mockFileName('pdf');
  const exportResult = await apiClient.exportVoterTurnoutReportPdf({
    filename,
  });
  const [filePath] = exportResult.unsafeUnwrap();
  await expect(filePath).toMatchPdfSnapshot({
    failureThreshold: 0.0001,
    customSnapshotIdentifier: 'voter-turnout-report',
  });
});

test('voter turnout report logging', async () => {
  const electionDefinition =
    electionTwoPartyPrimaryFixtures.readElectionDefinition();

  const { apiClient, auth, logger, mockPrinterHandler, usbPlatform } =
    buildTestEnvironment();
  await configureMachine(apiClient, auth, electionDefinition, {
    registeredVoterCounts: {
      'precinct-1': 500,
      'precinct-2': 400,
    },
  });
  mockElectionManagerAuth(auth, electionDefinition.election);
  mockPrinterHandler.connectPrinter(HP_4001_PRINTER_CONFIG);
  await attachUsbDrive(apiClient, usbPlatform);

  // successful file export
  const validFileName = mockFileName('pdf');
  const validExportResult = await apiClient.exportVoterTurnoutReportPdf({
    filename: validFileName,
  });
  validExportResult.assertOk('export should have succeeded');
  const usbRelativeFilePath = generateReportPath(
    electionDefinition,
    validFileName
  );
  expect(logger.log).lastCalledWith(LogEventId.FileSaved, 'election_manager', {
    disposition: 'success',
    message: `Saved voter turnout report PDF file to ${usbRelativeFilePath} on the USB drive.`,
    path: usbRelativeFilePath,
  });

  // failed file export
  usbPlatform.removeDrive(devsdb);
  const invalidFilename = mockFileName('pdf');
  const invalidExportResult = await apiClient.exportVoterTurnoutReportPdf({
    filename: invalidFilename,
  });
  invalidExportResult.assertErr('export should have failed');
  const invalidUsbRelativeFilePath = generateReportPath(
    electionDefinition,
    invalidFilename
  );
  expect(logger.log).lastCalledWith(LogEventId.FileSaved, 'election_manager', {
    disposition: 'failure',
    message: `Failed to save voter turnout report PDF file to ${invalidUsbRelativeFilePath} on the USB drive.`,
    path: invalidUsbRelativeFilePath,
  });

  // successful print
  await apiClient.printVoterTurnoutReport();
  expect(logger.log).lastCalledWith(
    LogEventId.ElectionReportPrinted,
    'election_manager',
    {
      message: `User printed the voter turnout report.`,
      disposition: 'success',
    }
  );

  // failed print
  mockPrinterHandler.disconnectPrinter();
  await apiClient.printVoterTurnoutReport();
  expect(logger.log).lastCalledWith(
    LogEventId.ElectionReportPrinted,
    'election_manager',
    {
      message: `Error in attempting to print the voter turnout report: cannot print without printer connected`,
      disposition: 'failure',
    }
  );

  // preview
  await apiClient.getVoterTurnoutReportPreview();
  expect(logger.log).lastCalledWith(
    LogEventId.ElectionReportPreviewed,
    'election_manager',
    {
      message: `User previewed the voter turnout report.`,
      disposition: 'success',
    }
  );
});

test('voter turnout report warning', async () => {
  const electionDefinition =
    electionTwoPartyPrimaryFixtures.readElectionDefinition();
  const { apiClient, auth } = buildTestEnvironment();
  await configureMachine(apiClient, auth, electionDefinition, {
    registeredVoterCounts: {
      'precinct-1': 500,
      'precinct-2': 400,
    },
  });
  mockElectionManagerAuth(auth, electionDefinition.election);

  vi.mocked(renderToPdf).mockResolvedValueOnce(err('content-too-large'));
  expect(await apiClient.getVoterTurnoutReportPreview()).toEqual({
    pdf: undefined,
    warning: { type: 'content-too-large' },
  });
});

test('voter turnout report with split precinct registered voter counts', async () => {
  const electionDefinition =
    electionPrimaryPrecinctSplitsFixtures.readElectionDefinition();
  const { apiClient, auth, workspace } = buildTestEnvironment();
  mockSystemAdministratorAuth(auth);

  const registeredVoterCounts: ElectionRegisteredVoterCounts = {
    'precinct-c2': {
      splits: {
        'precinct-c2-split-1': 200,
        'precinct-c2-split-2': 150,
      },
    },
  };
  const electionPackageBuffer = await zipFile({
    [ElectionPackageFileName.ELECTION]: electionDefinition.electionData,
    [ElectionPackageFileName.METADATA]: JSON.stringify(LATEST_METADATA),
    [ElectionPackageFileName.SYSTEM_SETTINGS]: JSON.stringify(
      DEFAULT_SYSTEM_SETTINGS
    ),
    [ElectionPackageFileName.APP_STRINGS]: JSON.stringify({}),
    [ElectionPackageFileName.REGISTERED_VOTER_COUNTS]: JSON.stringify(
      registeredVoterCounts
    ),
  });
  const electionFilePath = saveTmpFile(electionPackageBuffer);
  const { electionId } = (
    await apiClient.configure({ electionFilePath })
  ).unsafeUnwrap();

  expect(workspace.store.getRegisteredVoterCounts(electionId)).toEqual(
    fromTotalRegisteredVoterCounts(registeredVoterCounts)
  );
});

test.each([
  { includeSignatureLinesOnVxAdminReports: false, expectedCount: 0 },
  { includeSignatureLinesOnVxAdminReports: true, expectedCount: 1 },
])(
  'voter turnout report signature lines when setting is $includeSignatureLinesOnVxAdminReports',
  async ({ includeSignatureLinesOnVxAdminReports, expectedCount }) => {
    const electionDefinition =
      electionTwoPartyPrimaryFixtures.readElectionDefinition();
    const { apiClient, auth, mockPrinterHandler } = buildTestEnvironment();
    await configureMachine(apiClient, auth, electionDefinition, {
      registeredVoterCounts: {
        'precinct-1': 500,
        'precinct-2': 400,
      },
      systemSettings: {
        ...DEFAULT_SYSTEM_SETTINGS,
        includeSignatureLinesOnVxAdminReports,
      },
    });
    mockElectionManagerAuth(auth, electionDefinition.election);
    mockPrinterHandler.connectPrinter(HP_4001_PRINTER_CONFIG);

    await apiClient.printVoterTurnoutReport();
    expect(
      await countCertificationSignaturesInLastPrint(mockPrinterHandler)
    ).toEqual(expectedCount);
  }
);

test('voter turnout report breaks turnout out by party in a closed primary with counts by party', async () => {
  const electionDefinition =
    electionTwoPartyPrimaryFixtures.readElectionDefinition();
  const { election } = electionDefinition;
  const { apiClient, auth, mockPrinterHandler } = buildTestEnvironment();
  mockSystemAdministratorAuth(auth);
  await configureWithRegisteredVoterCountsByParty(
    apiClient,
    electionDefinition,
    {
      'precinct-1': { total: 16, byParty: { 0: 8, 1: 5 }, nonpartisan: 3 },
      'precinct-2': { total: 10, byParty: { 0: 4, 1: 6 } },
    }
  );
  mockElectionManagerAuth(auth, election);
  await apiClient.setManualResults({
    precinctId: 'precinct-1',
    ballotStyleGroupId: '1M',
    votingMethod: 'precinct',
    manualResults: buildManualResultsFixture({
      election,
      ballotCount: 6,
      contestResultsSummaries: {},
    }),
  });

  mockPrinterHandler.connectPrinter(HP_4001_PRINTER_CONFIG);
  await apiClient.printVoterTurnoutReport();
  const text = await pdfToText(
    assertDefined(mockPrinterHandler.getLastPrintPath())
  );
  expect(text).toContain('Mammal');
  expect(text).toContain('Fish');
  expect(text).toContain('Nonpartisan');
  // Mammal in precinct 1: 6 / 8
  expect(text).toContain('75.0%');
  // Precinct 1: 6 / 16
  expect(text).toContain('37.5%');
});

test.each([
  {
    description: 'in a general election',
    electionDefinition: readElectionGeneralDefinition(),
  },
  {
    description: 'in a combined ballot primary',
    electionDefinition:
      electionCombinedBallotPrimaryFixtures.readElectionDefinition(),
  },
])(
  'voter turnout report has no party rows $description',
  async ({ electionDefinition }) => {
    const { apiClient, auth, mockPrinterHandler } = buildTestEnvironment();
    mockSystemAdministratorAuth(auth);
    await configureWithRegisteredVoterCountsByParty(
      apiClient,
      electionDefinition,
      partyCountsForEveryPrecinct(electionDefinition)
    );
    mockElectionManagerAuth(auth, electionDefinition.election);

    mockPrinterHandler.connectPrinter(HP_4001_PRINTER_CONFIG);
    await apiClient.printVoterTurnoutReport();
    const text = await pdfToText(
      assertDefined(mockPrinterHandler.getLastPrintPath())
    );
    expect(text).not.toContain('Nonpartisan');
  }
);

test('voter turnout report has no party rows without counts by party', async () => {
  const electionDefinition =
    electionTwoPartyPrimaryFixtures.readElectionDefinition();
  const { apiClient, auth, mockPrinterHandler } = buildTestEnvironment();
  await configureMachine(apiClient, auth, electionDefinition, {
    registeredVoterCounts: { 'precinct-1': 500, 'precinct-2': 400 },
  });
  mockElectionManagerAuth(auth, electionDefinition.election);

  mockPrinterHandler.connectPrinter(HP_4001_PRINTER_CONFIG);
  await apiClient.printVoterTurnoutReport();
  const text = await pdfToText(
    assertDefined(mockPrinterHandler.getLastPrintPath())
  );
  expect(text).not.toContain('Mammal');
});

test('updating registered voter counts replaces the counts of the listed precincts and changes the voter turnout report', async () => {
  const electionDefinition =
    electionTwoPartyPrimaryFixtures.readElectionDefinition();
  const { election } = electionDefinition;
  const { apiClient, auth, logger, mockPrinterHandler, workspace } =
    buildTestEnvironment();
  mockSystemAdministratorAuth(auth);
  await configureWithRegisteredVoterCountsByParty(
    apiClient,
    electionDefinition,
    {
      'precinct-1': { total: 16, byParty: { 0: 8, 1: 5 }, nonpartisan: 3 },
      'precinct-2': { total: 10, byParty: { 0: 4, 1: 6 } },
    }
  );
  mockElectionManagerAuth(auth, election);
  await apiClient.setManualResults({
    precinctId: 'precinct-1',
    ballotStyleGroupId: '1M',
    votingMethod: 'precinct',
    manualResults: buildManualResultsFixture({
      election,
      ballotCount: 6,
      contestResultsSummaries: {},
    }),
  });

  const updatedCount: RegisteredVoterCount = {
    total: 24,
    byParty: { 0: 12, 1: 10 },
    nonpartisan: 2,
  };
  expect(
    await apiClient.updateRegisteredVoterCountsAfterConfiguration({
      precincts: [
        { precinctId: 'precinct-1', registeredVoterCounts: updatedCount },
      ],
    })
  ).toEqual(ok());
  expect(logger.logAsCurrentRole).toHaveBeenLastCalledWith(
    LogEventId.RegisteredVoterCountsUpdated,
    {
      message:
        'Updated registered voter counts for precincts precinct-1 in the configured election.',
      disposition: 'success',
    }
  );
  expect(await apiClient.getRegisteredVoterCounts()).toEqual({
    'precinct-1': updatedCount,
    'precinct-2': { total: 10, byParty: { 0: 4, 1: 6 } },
  });

  mockPrinterHandler.connectPrinter(HP_4001_PRINTER_CONFIG);
  await apiClient.printVoterTurnoutReport();
  const text = await pdfToText(
    assertDefined(mockPrinterHandler.getLastPrintPath())
  );
  // Mammal in precinct 1: 6 / 12
  expect(text).toContain('50.0%');
  // Precinct 1: 6 / 24
  expect(text).toContain('25.0%');

  (
    await apiClient.updateRegisteredVoterCountsAfterConfiguration({
      precincts: [{ precinctId: 'precinct-2' }],
    })
  ).unsafeUnwrap();
  expect(
    workspace.store.getRegisteredVoterCounts(
      assertDefined(workspace.store.getCurrentElectionId())
    )
  ).toEqual({ 'precinct-1': updatedCount });
});

test('updating registered voter counts replaces split counts', async () => {
  const electionDefinition =
    electionPrimaryPrecinctSplitsFixtures.readElectionDefinition();
  const { apiClient, auth } = buildTestEnvironment();
  mockSystemAdministratorAuth(auth);
  await configureWithRegisteredVoterCountsByParty(
    apiClient,
    electionDefinition,
    {
      'precinct-c2': {
        splits: {
          'precinct-c2-split-1': { total: 20, byParty: { 0: 20, 1: 0 } },
          'precinct-c2-split-2': { total: 7, byParty: { 0: 3, 1: 4 } },
        },
      },
    }
  );
  mockElectionManagerAuth(auth, electionDefinition.election);

  const precinctC2Counts: PrecinctWithSplitsRegisteredVoterCountsByParty = {
    splits: {
      'precinct-c2-split-1': { total: 9, byParty: { 0: 5, 1: 4 } },
    },
  };
  (
    await apiClient.updateRegisteredVoterCountsAfterConfiguration({
      precincts: [
        { precinctId: 'precinct-c2', registeredVoterCounts: precinctC2Counts },
      ],
    })
  ).unsafeUnwrap();
  expect(await apiClient.getRegisteredVoterCounts()).toEqual({
    'precinct-c2': precinctC2Counts,
  });
});

test('updating registered voter counts rejects parties that are not in the election', async () => {
  const electionDefinition =
    electionTwoPartyPrimaryFixtures.readElectionDefinition();
  const { apiClient, auth, logger } = buildTestEnvironment();
  mockSystemAdministratorAuth(auth);
  const registeredVoterCounts: ElectionRegisteredVoterCountsByParty = {
    'precinct-1': { total: 16, byParty: { 0: 8, 1: 8 } },
  };
  await configureWithRegisteredVoterCountsByParty(
    apiClient,
    electionDefinition,
    registeredVoterCounts
  );
  mockElectionManagerAuth(auth, electionDefinition.election);

  expect(
    await apiClient.updateRegisteredVoterCountsAfterConfiguration({
      precincts: [
        {
          precinctId: 'precinct-1',
          registeredVoterCounts: { total: 5, byParty: { 'not-a-party': 5 } },
        },
      ],
    })
  ).toEqual(err('invalid-registered-voter-count-party'));
  expect(logger.logAsCurrentRole).toHaveBeenLastCalledWith(
    LogEventId.RegisteredVoterCountsUpdated,
    {
      message:
        'Error updating registered voter counts for precincts precinct-1 in the configured election: registered voter counts include a party that is not in the election.',
      disposition: 'failure',
    }
  );
  expect(await apiClient.getRegisteredVoterCounts()).toEqual(
    registeredVoterCounts
  );
});

test('updating registered voter counts is rejected once results are official', async () => {
  const electionDefinition =
    electionPrimaryPrecinctSplitsFixtures.readElectionDefinition();
  const { apiClient, auth } = buildTestEnvironment();
  await configureMachine(apiClient, auth, electionDefinition);
  mockElectionManagerAuth(auth, electionDefinition.election);
  await apiClient.markResultsOfficial();

  await suppressingConsoleOutput(async () => {
    await expect(
      apiClient.updateRegisteredVoterCountsAfterConfiguration({
        precincts: [
          { precinctId: 'precinct-c1-w1', registeredVoterCounts: undefined },
        ],
      })
    ).rejects.toThrow(
      'Cannot edit registered voter counts after results are official'
    );
  });
});

test('updating registered voter counts rejects counts that do not fit the precinct', async () => {
  const electionDefinition =
    electionPrimaryPrecinctSplitsFixtures.readElectionDefinition();
  const { apiClient, auth } = buildTestEnvironment();
  await configureMachine(apiClient, auth, electionDefinition);
  mockElectionManagerAuth(auth, electionDefinition.election);

  await suppressingConsoleOutput(async () => {
    await expect(
      apiClient.updateRegisteredVoterCountsAfterConfiguration({
        precincts: [
          { precinctId: 'precinct-c2', registeredVoterCounts: { total: 5 } },
        ],
      })
    ).rejects.toThrow('Registered voter counts do not match the precinct');
    await expect(
      apiClient.updateRegisteredVoterCountsAfterConfiguration({
        precincts: [
          { precinctId: 'not-a-precinct', registeredVoterCounts: { total: 5 } },
        ],
      })
    ).rejects.toThrow('Precinct not found');
    await expect(
      apiClient.updateRegisteredVoterCountsAfterConfiguration({
        precincts: [
          {
            precinctId: 'precinct-c1-w2',
            registeredVoterCounts: { total: 5, byParty: { 0: 1 } },
          },
        ],
      })
    ).rejects.toThrow();
  });
  expect(await apiClient.getRegisteredVoterCounts()).toBeNull();
});
