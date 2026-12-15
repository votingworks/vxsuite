import { afterEach, beforeEach, expect, test, vi } from 'vitest';
import type React from 'react';
import {
  electionGridLayoutNewHampshireTestBallotFixtures,
  electionCombinedBallotPrimaryFixtures,
  electionTwoPartyPrimaryFixtures,
} from '@votingworks/fixtures';
import {
  BooleanEnvironmentVariableName,
  buildManualResultsFixture,
  getFeatureFlagMock,
} from '@votingworks/utils';
import {
  HP_4001_PRINTER_CONFIG,
  type MemoryPrinterHandler,
  renderToPdf,
} from '@votingworks/printing';
import { assert, err } from '@votingworks/basics';
import type { Client } from '@votingworks/grout';
import { LogEventId } from '@votingworks/logging';
import {
  type BallotStyleGroupId,
  DEFAULT_SYSTEM_SETTINGS,
} from '@votingworks/types';
import {
  attachUsbDrive,
  buildTestEnvironment,
  countCertificationSignaturesInLastPrint,
  configureMachine,
  devsdb,
  mockElectionManagerAuth,
} from '../test/app.ts';
import {
  type MockCastVoteRecordFile,
  addMockCvrFileToStore,
} from '../test/mock_cvr_file.ts';
import type { Api } from './app.ts';
import type { TallyReportSpec } from './reports/tally_report.ts';
import { mockFileName } from '../test/csv.ts';
import { generateReportPath } from './util/filenames.ts';

vi.setConfig({
  testTimeout: 60_000,
});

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

// mock SKIP_CVR_BALLOT_HASH_CHECK to allow us to use old cvr fixtures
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

async function expectIdenticalSnapshotsAcrossExportMethods({
  apiClient,
  mockPrinterHandler,
  reportSpec,
  customSnapshotIdentifier,
}: {
  apiClient: Client<Api>;
  mockPrinterHandler: MemoryPrinterHandler;
  reportSpec: TallyReportSpec;
  customSnapshotIdentifier: string;
}) {
  const { pdf } = await apiClient.getTallyReportPreview(reportSpec);
  await expect(pdf).toMatchPdfSnapshot({
    failureThreshold: 0.036,
    customSnapshotIdentifier,
  });

  await apiClient.printTallyReport(reportSpec);
  const printPath = mockPrinterHandler.getLastPrintPath();
  assert(printPath !== undefined);
  await expect(printPath).toMatchPdfSnapshot({
    failureThreshold: 0.05,
    customSnapshotIdentifier,
  });

  const filename = mockFileName('pdf');
  const exportResult = await apiClient.exportTallyReportPdf({
    ...reportSpec,
    filename,
  });
  const [filePath] = exportResult.unsafeUnwrap();
  await expect(filePath).toMatchPdfSnapshot({
    failureThreshold: 0.05,
    customSnapshotIdentifier,
  });
}

// test split into two parts because it is long running
test('general election tally report PDF - Part 1', async () => {
  const electionDefinition =
    electionGridLayoutNewHampshireTestBallotFixtures.readElectionDefinition();

  const { apiClient, auth, mockPrinterHandler, usbPlatform } =
    buildTestEnvironment();
  await configureMachine(apiClient, auth, electionDefinition);
  mockElectionManagerAuth(auth, electionDefinition.election);

  mockPrinterHandler.connectPrinter(HP_4001_PRINTER_CONFIG);

  await attachUsbDrive(apiClient, usbPlatform);

  function snapshotReport({
    spec,
    identifier,
  }: {
    spec: TallyReportSpec;
    identifier: string;
  }) {
    return expectIdenticalSnapshotsAcrossExportMethods({
      apiClient,
      mockPrinterHandler,
      reportSpec: spec,
      customSnapshotIdentifier: identifier,
    });
  }

  // shows report with all zeros
  await snapshotReport({
    spec: {
      filter: {},
      groupBy: {},
    },
    identifier: 'tally-report-zero',
  });
});

test('tally report PDF with signature lines', async () => {
  const electionDefinition =
    electionGridLayoutNewHampshireTestBallotFixtures.readElectionDefinition();

  const { apiClient, auth, mockPrinterHandler, usbPlatform } =
    buildTestEnvironment();
  await configureMachine(apiClient, auth, electionDefinition, {
    systemSettings: {
      ...DEFAULT_SYSTEM_SETTINGS,
      includeSignatureLinesOnVxAdminReports: true,
    },
  });
  mockElectionManagerAuth(auth, electionDefinition.election);

  mockPrinterHandler.connectPrinter(HP_4001_PRINTER_CONFIG);
  await attachUsbDrive(apiClient, usbPlatform);

  await expectIdenticalSnapshotsAcrossExportMethods({
    apiClient,
    mockPrinterHandler,
    reportSpec: { filter: {}, groupBy: {} },
    customSnapshotIdentifier: 'tally-report-signature-line',
  });
});

test.each([
  { includeSignatureLinesOnVxAdminReports: false, expectedCount: 0 },
  { includeSignatureLinesOnVxAdminReports: true, expectedCount: 2 },
])(
  'grouped tally report signature lines when setting is $includeSignatureLinesOnVxAdminReports',
  async ({ includeSignatureLinesOnVxAdminReports, expectedCount }) => {
    const electionDefinition =
      electionGridLayoutNewHampshireTestBallotFixtures.readElectionDefinition();
    const { apiClient, auth, mockPrinterHandler } = buildTestEnvironment();
    await configureMachine(apiClient, auth, electionDefinition, {
      systemSettings: {
        ...DEFAULT_SYSTEM_SETTINGS,
        includeSignatureLinesOnVxAdminReports,
      },
    });
    mockElectionManagerAuth(auth, electionDefinition.election);
    mockPrinterHandler.connectPrinter(HP_4001_PRINTER_CONFIG);

    await apiClient.printTallyReport({
      filter: {},
      groupBy: { groupByVotingMethod: true },
    });
    expect(
      await countCertificationSignaturesInLastPrint(mockPrinterHandler)
    ).toEqual(expectedCount);
  }
);

test('general election tally report PDF - Part 2', async () => {
  const electionDefinition =
    electionGridLayoutNewHampshireTestBallotFixtures.readElectionDefinition();
  const { castVoteRecordExport } =
    electionGridLayoutNewHampshireTestBallotFixtures;
  const { election } = electionDefinition;

  const { apiClient, auth, mockPrinterHandler, usbPlatform } =
    buildTestEnvironment();
  await configureMachine(apiClient, auth, electionDefinition);
  mockElectionManagerAuth(auth, electionDefinition.election);

  mockPrinterHandler.connectPrinter(HP_4001_PRINTER_CONFIG);
  await attachUsbDrive(apiClient, usbPlatform);

  function snapshotReport({
    spec,
    identifier,
  }: {
    spec: TallyReportSpec;
    identifier: string;
  }) {
    return expectIdenticalSnapshotsAcrossExportMethods({
      apiClient,
      mockPrinterHandler,
      reportSpec: spec,
      customSnapshotIdentifier: identifier,
    });
  }

  const loadFileResult = await apiClient.addCastVoteRecordFile({
    path: castVoteRecordExport.asDirectoryPath(),
  });
  loadFileResult.assertOk('load file failed');

  // shows full election report populated with data
  await snapshotReport({
    spec: {
      filter: {},
      groupBy: {},
    },
    identifier: 'tally-report',
  });

  // shows filtered report
  await snapshotReport({
    spec: {
      filter: { votingMethods: ['absentee'] },
      groupBy: {},
    },
    identifier: 'tally-report-simple-filter',
  });

  // handles report with complex filter
  await snapshotReport({
    spec: {
      filter: {
        votingMethods: ['absentee'],
        precinctIds: ['town-id-00701-precinct-id-default'],
        ballotStyleGroupIds: ['card-number-3'] as BallotStyleGroupId[],
      },
      groupBy: {},
    },
    identifier: 'tally-report-complex-filter',
  });

  // splits report according to group by
  await snapshotReport({
    spec: {
      filter: {},
      groupBy: { groupByVotingMethod: true },
    },
    identifier: 'tally-report-grouped',
  });

  await apiClient.setManualResults({
    precinctId: 'town-id-00701-precinct-id-default',
    ballotStyleGroupId: 'card-number-3',
    votingMethod: 'absentee',
    manualResults: buildManualResultsFixture({
      election,
      ballotCount: 10,
      contestResultsSummaries: {
        'Governor-061a401b': {
          type: 'candidate',
          ballots: 10,
          officialOptionTallies: {
            'Josiah-Bartlett-1bb99985': 5,
            'Hannah-Dustin-ab4ef7c8': 3,
            'John-Spencer-9ffb5970': 2,
          },
        },
      },
    }),
  });

  // splits report according to group by
  await snapshotReport({
    spec: {
      filter: {},
      groupBy: {},
    },
    identifier: 'tally-report-manual',
  });
});

test('tally report PDF - primary', async () => {
  const electionDefinition =
    electionTwoPartyPrimaryFixtures.readElectionDefinition();
  const { castVoteRecordExport } = electionTwoPartyPrimaryFixtures;

  const { apiClient, auth, mockPrinterHandler, usbPlatform } =
    buildTestEnvironment();
  await configureMachine(apiClient, auth, electionDefinition);
  mockElectionManagerAuth(auth, electionDefinition.election);

  mockPrinterHandler.connectPrinter(HP_4001_PRINTER_CONFIG);
  await attachUsbDrive(apiClient, usbPlatform);

  function snapshotReport({
    spec,
    identifier,
  }: {
    spec: TallyReportSpec;
    identifier: string;
  }) {
    return expectIdenticalSnapshotsAcrossExportMethods({
      apiClient,
      mockPrinterHandler,
      reportSpec: spec,
      customSnapshotIdentifier: identifier,
    });
  }

  // shows report with all zeros
  await snapshotReport({
    spec: {
      filter: {},
      groupBy: {},
    },
    identifier: 'primary-tally-report-zero',
  });

  const loadFileResult = await apiClient.addCastVoteRecordFile({
    path: castVoteRecordExport.asDirectoryPath(),
  });
  loadFileResult.assertOk('load file failed');

  // shows report populated with data
  await snapshotReport({
    spec: {
      filter: {},
      groupBy: {},
    },
    identifier: 'primary-tally-report',
  });
});

test('tally report warning', async () => {
  const electionDefinition =
    electionTwoPartyPrimaryFixtures.readElectionDefinition();

  const { apiClient, auth } = buildTestEnvironment();
  await configureMachine(apiClient, auth, electionDefinition);
  mockElectionManagerAuth(auth, electionDefinition.election);

  expect(
    (
      await apiClient.getTallyReportPreview({
        filter: {},
        groupBy: {},
      })
    ).warning
  ).toBeUndefined();

  expect(
    await apiClient.getTallyReportPreview({
      filter: {},
      // grouping by batch is invalid because there are no batches
      groupBy: { groupByBatch: true },
    })
  ).toEqual({
    pdf: undefined,
    warning: { type: 'no-reports-match-filter' },
  });

  vi.mocked(renderToPdf).mockResolvedValueOnce(err('content-too-large'));
  expect(
    await apiClient.getTallyReportPreview({
      filter: {},
      groupBy: {},
    })
  ).toEqual({
    pdf: undefined,
    warning: { type: 'content-too-large' },
  });

  // testing for other cases is in `warnings.test.ts`, here we simply want to
  // confirm that the warning is being passed through
});

test('tally report low ballot count warning uses system setting', async () => {
  const electionDefinition =
    electionTwoPartyPrimaryFixtures.readElectionDefinition();
  const { castVoteRecordExport } = electionTwoPartyPrimaryFixtures;

  const { apiClient, auth } = buildTestEnvironment();
  await configureMachine(apiClient, auth, electionDefinition, {
    systemSettings: {
      ...DEFAULT_SYSTEM_SETTINGS,
      tallyReportMinimumBallotCount: 10_000,
    },
  });
  mockElectionManagerAuth(auth, electionDefinition.election);

  (
    await apiClient.addCastVoteRecordFile({
      path: castVoteRecordExport.asDirectoryPath(),
    })
  ).assertOk('load file failed');

  expect(
    (
      await apiClient.getTallyReportPreview({
        filter: {},
        groupBy: {},
      })
    ).warning
  ).toEqual({
    type: 'privacy',
    subType: 'low-ballot-count',
    minimumBallotCount: 10_000,
    isOnlyOneReport: false,
  });
});

test.each([
  { redactLowBallotCounts: undefined, expectedRedactBelowBallotCount: 10_000 },
  { redactLowBallotCounts: false, expectedRedactBelowBallotCount: undefined },
])(
  'tally report redaction with redactLowBallotCounts $redactLowBallotCounts',
  async ({ redactLowBallotCounts, expectedRedactBelowBallotCount }) => {
    const electionDefinition =
      electionTwoPartyPrimaryFixtures.readElectionDefinition();
    const { castVoteRecordExport } = electionTwoPartyPrimaryFixtures;

    const { apiClient, auth } = buildTestEnvironment();
    await configureMachine(apiClient, auth, electionDefinition, {
      systemSettings: {
        ...DEFAULT_SYSTEM_SETTINGS,
        tallyReportMinimumBallotCount: 10_000,
        redactTallyReportsBelowMinimumBallotCount: true,
      },
    });
    mockElectionManagerAuth(auth, electionDefinition.election);

    (
      await apiClient.addCastVoteRecordFile({
        path: castVoteRecordExport.asDirectoryPath(),
      })
    ).assertOk('load file failed');

    vi.mocked(renderToPdf).mockClear();
    const { warning } = await apiClient.getTallyReportPreview({
      filter: {},
      groupBy: {},
      redactLowBallotCounts,
    });
    expect(warning).toEqual(
      expectedRedactBelowBallotCount === undefined
        ? {
            type: 'privacy',
            subType: 'low-ballot-count',
            minimumBallotCount: 10_000,
            isOnlyOneReport: false,
          }
        : undefined
    );

    const [{ document }] = vi.mocked(renderToPdf).mock.calls[0]! as [
      { document: React.ReactElement<{ children: React.ReactElement[] }> },
    ];
    expect(
      document.props.children.map(
        (report) =>
          (report.props as { redactBelowBallotCount?: number })
            .redactBelowBallotCount
      )
    ).toEqual([expectedRedactBelowBallotCount]);
  }
);

test('tally report logging', async () => {
  const electionDefinition =
    electionTwoPartyPrimaryFixtures.readElectionDefinition();

  const { apiClient, auth, logger, mockPrinterHandler, usbPlatform } =
    buildTestEnvironment();
  await configureMachine(apiClient, auth, electionDefinition);
  mockElectionManagerAuth(auth, electionDefinition.election);

  mockPrinterHandler.connectPrinter(HP_4001_PRINTER_CONFIG);
  await attachUsbDrive(apiClient, usbPlatform);

  const MOCK_REPORT_SPEC: TallyReportSpec = {
    filter: {},
    groupBy: { groupByPrecinct: true, groupByVotingMethod: true },
  };

  // successful file export
  const validFilename = mockFileName('pdf');
  const validExportResult = await apiClient.exportTallyReportPdf({
    ...MOCK_REPORT_SPEC,
    filename: validFilename,
  });
  validExportResult.assertOk('export failed');
  const validUsbRelativeFilePath = generateReportPath(
    electionDefinition,
    validFilename
  );
  expect(logger.log).lastCalledWith(LogEventId.FileSaved, 'election_manager', {
    disposition: 'success',
    message: `Saved tally report PDF file to ${validUsbRelativeFilePath} on the USB drive.`,
    path: validUsbRelativeFilePath,
  });

  // failed file export
  usbPlatform.removeDrive(devsdb);
  const invalidFilename = mockFileName('pdf');
  const invalidExportResult = await apiClient.exportTallyReportPdf({
    ...MOCK_REPORT_SPEC,
    filename: invalidFilename,
  });
  invalidExportResult.assertErr('export should have failed');
  const invalidUsbRelativeFilePath = generateReportPath(
    electionDefinition,
    invalidFilename
  );
  expect(logger.log).lastCalledWith(LogEventId.FileSaved, 'election_manager', {
    disposition: 'failure',
    message: `Failed to save tally report PDF file to ${invalidUsbRelativeFilePath} on the USB drive.`,
    path: invalidUsbRelativeFilePath,
  });

  // successful print
  await apiClient.printTallyReport(MOCK_REPORT_SPEC);
  expect(logger.log).lastCalledWith(
    LogEventId.ElectionReportPrinted,
    'election_manager',
    {
      message: `User printed a tally report.`,
      disposition: 'success',
    }
  );

  // failed print
  mockPrinterHandler.disconnectPrinter();
  await apiClient.printTallyReport(MOCK_REPORT_SPEC);
  expect(logger.log).lastCalledWith(
    LogEventId.ElectionReportPrinted,
    'election_manager',
    {
      message: `Error in attempting to print tally report: cannot print without printer connected`,
      disposition: 'failure',
    }
  );

  // preview
  await apiClient.getTallyReportPreview(MOCK_REPORT_SPEC);
  expect(logger.log).lastCalledWith(
    LogEventId.ElectionReportPreviewed,
    'election_manager',
    {
      message: `User previewed a tally report.`,
      disposition: 'success',
    }
  );
});

test('tally report PDF - combined ballot primary', async () => {
  const electionDefinition =
    electionCombinedBallotPrimaryFixtures.readElectionDefinition();

  const { apiClient, auth, workspace, mockPrinterHandler, usbPlatform } =
    buildTestEnvironment();
  const electionId = await configureMachine(
    apiClient,
    auth,
    electionDefinition
  );
  mockElectionManagerAuth(auth, electionDefinition.election);

  mockPrinterHandler.connectPrinter(HP_4001_PRINTER_CONFIG);
  await attachUsbDrive(apiClient, usbPlatform);

  function snapshotReport({
    spec,
    identifier,
  }: {
    spec: TallyReportSpec;
    identifier: string;
  }) {
    return expectIdenticalSnapshotsAcrossExportMethods({
      apiClient,
      mockPrinterHandler,
      reportSpec: spec,
      customSnapshotIdentifier: identifier,
    });
  }

  // shows report with all zeros
  await snapshotReport({
    spec: {
      filter: {},
      groupBy: {},
    },
    identifier: 'combined-ballot-primary-tally-report-zero',
  });

  const baseCvr: Omit<MockCastVoteRecordFile[number], 'votes'> = {
    ballotStyleGroupId: 'ballot-style-1',
    batchId: 'batch-1',
    scannerId: 'scanner-1',
    precinctId: 'precinct-1',
    votingMethod: 'precinct',
    card: { type: 'hmpb', sheetNumber: 1 },
  };
  const mockCastVoteRecordFile: MockCastVoteRecordFile = [
    {
      ...baseCvr,
      votes: {
        'governor-democratic': ['alice-jones'],
        'circuit-court-judge': ['margaret-chen'],
      },
      multiplier: 3,
    },
    {
      ...baseCvr,
      votes: {
        'governor-republican': ['dave-wilson'],
        'circuit-court-judge': ['margaret-chen'],
      },
      multiplier: 2,
    },
    {
      ...baseCvr,
      votes: {
        'governor-libertarian': ['grace-kim'],
        'circuit-court-judge': ['margaret-chen'],
      },
    },
    // Nonpartisan only
    {
      ...baseCvr,
      votes: { 'circuit-court-judge': ['margaret-chen'] },
    },
    // Crossover vote - only nonpartisan votes count
    {
      ...baseCvr,
      votes: {
        'governor-democratic': ['carol-white'],
        'governor-republican': ['frank-lee'],
        'circuit-court-judge': ['margaret-chen'],
      },
    },
  ];
  addMockCvrFileToStore({
    electionId,
    mockCastVoteRecordFile,
    store: workspace.store,
    pollingPlaceId: 'polling-place-1',
  });

  // shows report populated with data
  await snapshotReport({
    spec: {
      filter: {},
      groupBy: {},
    },
    identifier: 'combined-ballot-primary-tally-report',
  });
});

test('tally report logging notes skipped redaction', async () => {
  const electionDefinition =
    electionTwoPartyPrimaryFixtures.readElectionDefinition();

  const { apiClient, auth, logger, mockPrinterHandler, usbPlatform } =
    buildTestEnvironment();
  await configureMachine(apiClient, auth, electionDefinition, {
    systemSettings: {
      ...DEFAULT_SYSTEM_SETTINGS,
      tallyReportMinimumBallotCount: 20,
      redactTallyReportsBelowMinimumBallotCount: true,
    },
  });
  mockElectionManagerAuth(auth, electionDefinition.election);
  mockPrinterHandler.connectPrinter(HP_4001_PRINTER_CONFIG);
  await attachUsbDrive(apiClient, usbPlatform);

  const reportSpec: TallyReportSpec = {
    filter: {},
    groupBy: {},
    redactLowBallotCounts: false,
  };
  const note = ' Results below the minimum ballot count were not redacted.';

  await apiClient.printTallyReport(reportSpec);
  expect(logger.log).lastCalledWith(
    LogEventId.ElectionReportPrinted,
    'election_manager',
    {
      message: `User printed a tally report.${note}`,
      disposition: 'success',
    }
  );

  const filename = mockFileName('pdf');
  (await apiClient.exportTallyReportPdf({ ...reportSpec, filename })).assertOk(
    'export failed'
  );
  const usbRelativeFilePath = generateReportPath(electionDefinition, filename);
  expect(logger.log).lastCalledWith(LogEventId.FileSaved, 'election_manager', {
    disposition: 'success',
    message: `Saved tally report PDF file to ${usbRelativeFilePath} on the USB drive.${note}`,
    path: usbRelativeFilePath,
  });
});
