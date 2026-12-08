import { readFileSync } from 'node:fs';
import { find } from '@votingworks/basics';
import {
  electionFamousNames2021Fixtures,
  makeTemporaryDirectory,
} from '@votingworks/fixtures';
import {
  allBaseBallotProps,
  ballotTemplates,
  createPlaywrightRendererPool,
  renderAllBallotPdfsAndCreateElectionDefinition,
} from '@votingworks/hmpb';
import type { Logger } from '@votingworks/logging';
import { mockScannerStatus } from '@votingworks/pdi-scanner';
import {
  type BaseBallotProps,
  DEFAULT_SYSTEM_SETTINGS,
  type GrayImageData,
  LATEST_SOFTWARE_VERSION,
  type SheetOf,
} from '@votingworks/types';
import {
  BooleanEnvironmentVariableName,
  getFeatureFlagMock,
} from '@votingworks/utils';
import { beforeEach, expect, test, vi } from 'vitest';
import {
  ballotImages,
  POLLING_PLACE_ID_COMPETE_BMD,
  simulateScan,
  toGrayscaleSheet,
  withApp,
} from '../test/helpers/scanner_helpers.ts';
import {
  configureApp,
  pdfToImageSheet,
  waitForStatus,
} from '../test/helpers/shared_helpers.ts';
import { cleanLogData, delays } from './scanner.ts';

vi.setConfig({ testTimeout: 20_000 });

const mockFeatureFlagger = getFeatureFlagMock();

vi.mock(import('@votingworks/utils'), async (importActual) => ({
  ...(await importActual()),
  isFeatureFlagEnabled: (flag) => mockFeatureFlagger.isEnabled(flag),
}));

beforeEach(() => {
  mockFeatureFlagger.resetFeatureFlags();
  mockFeatureFlagger.enableFeatureFlag(
    BooleanEnvironmentVariableName.SKIP_ELECTION_PACKAGE_AUTHENTICATION
  );
});

const UUID_PATTERN =
  /[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}/g;
const JSON_STRING_FIELDS = ['eventObject', 'changedFields', 'newState'];

function parseJsonStringFields(data: Record<string, unknown>): unknown {
  return Object.fromEntries(
    Object.entries(data).map(([key, value]) => [
      key,
      JSON_STRING_FIELDS.includes(key) && typeof value === 'string'
        ? JSON.parse(value)
        : value,
    ])
  );
}

function loggedEntries(logger: Logger): unknown[] {
  const logCalls = vi.mocked(logger.log).mock;
  const logAsCurrentRoleCalls = vi.mocked(logger.logAsCurrentRole).mock;
  const entries = [
    ...logCalls.calls.map(([eventId, user, data], i) => ({
      order: logCalls.invocationCallOrder[i]!,
      entry: { eventId, user, data: parseJsonStringFields(data ?? {}) },
    })),
    ...logAsCurrentRoleCalls.calls.map(
      ([eventId, data, , fallbackUser], i) => ({
        order: logAsCurrentRoleCalls.invocationCallOrder[i]!,
        entry: {
          eventId,
          user: `current role (fallback: ${fallbackUser})`,
          data: parseJsonStringFields(data ?? {}),
        },
      })
    ),
  ];
  return JSON.parse(
    JSON.stringify(
      entries.toSorted((a, b) => a.order - b.order).map(({ entry }) => entry)
    ).replace(UUID_PATTERN, '<uuid>')
  );
}

async function scanAndSnapshotLogs(
  configureOptions: Parameters<typeof configureApp>[3],
  sheet: SheetOf<GrayImageData>
): Promise<unknown[]> {
  let entries: unknown[] = [];
  await withApp(
    async ({
      apiClient,
      mockScanner,
      mockUsbDrive,
      mockAuth,
      logger,
      clock,
    }) => {
      await configureApp(apiClient, mockAuth, mockUsbDrive, configureOptions);
      clock.increment(delays.DELAY_SCANNING_ENABLED_POLLING_INTERVAL);
      await waitForStatus(apiClient, { state: 'waiting_for_ballot' });
      vi.mocked(logger.log).mockClear();
      vi.mocked(logger.logAsCurrentRole).mockClear();

      await simulateScan(apiClient, mockScanner, sheet);
      await waitForStatus(apiClient, {
        state: 'accepting',
        interpretation: { type: 'ValidSheet' },
      });
      mockScanner.setScannerStatus(mockScannerStatus.idleScanningDisabled);
      clock.increment(delays.DELAY_SCANNER_STATUS_POLLING_INTERVAL);
      await waitForStatus(apiClient, {
        state: 'accepted',
        interpretation: { type: 'ValidSheet' },
        ballotsCounted: 1,
      });
      entries = loggedEntries(logger);
    }
  );
  return entries;
}

test('logs for scanning a summary ballot', async () => {
  const entries = await scanAndSnapshotLogs(
    { testMode: true, pollingPlaceId: POLLING_PLACE_ID_COMPETE_BMD },
    await ballotImages.completeBmd('b6a0c2d4-5f1e-4c8a-9d3b-7e2f1a0c9b8d')
  );
  expect(entries).toMatchSnapshot();
});

test('logs for scanning a hand-marked ballot with an audit ID', async () => {
  const electionDefinition =
    electionFamousNames2021Fixtures.readElectionDefinition();
  const ballotProps: BaseBallotProps = {
    ...find(
      allBaseBallotProps(electionDefinition.election),
      (props) => props.ballotMode === 'official'
    ),
    ballotAuditId: 'hmpb-audit-id-1',
  };
  const rendererPool = await createPlaywrightRendererPool();
  const { ballotPaths, electionDefinition: electionDefinitionWithAuditId } =
    await renderAllBallotPdfsAndCreateElectionDefinition(
      rendererPool,
      ballotTemplates.VxDefaultBallot,
      [ballotProps],
      (ballotStyle) => ballotStyle.orderedCandidatesByContest,
      { format: 'vxf', version: LATEST_SOFTWARE_VERSION },
      DEFAULT_SYSTEM_SETTINGS,
      { path: makeTemporaryDirectory() }
    );
  await rendererPool.close();
  const sheet = toGrayscaleSheet(
    await pdfToImageSheet(readFileSync(ballotPaths[0]!))
  );

  const entries = await scanAndSnapshotLogs(
    {
      electionPackage: {
        electionDefinition: electionDefinitionWithAuditId,
        systemSettings: {
          ...DEFAULT_SYSTEM_SETTINGS,
          precinctScanEnableBallotAuditIds: true,
        },
      },
      pollingPlaceId: `${ballotProps.precinctId}-polling-place`,
    },
    sheet
  );
  expect(entries).toMatchSnapshot();
});

test('cleanLogData hides marked subkeys only when present on an object', () => {
  expect(
    JSON.parse(
      JSON.stringify(
        {
          withId: { metadata: { precinctId: 'p', ballotAuditId: 'secret' } },
          withoutId: { metadata: { precinctId: 'p' } },
          nullMetadata: { metadata: null },
          stringMetadata: { metadata: 'not an object' },
          inheritedPropertyName: { constructor: { a: 1 } },
        },
        cleanLogData
      )
    )
  ).toEqual({
    withId: { metadata: { precinctId: 'p', ballotAuditId: '[hidden]' } },
    withoutId: { metadata: { precinctId: 'p' } },
    nullMetadata: { metadata: null },
    stringMetadata: { metadata: 'not an object' },
    inheritedPropertyName: { constructor: { a: 1 } },
  });
});
