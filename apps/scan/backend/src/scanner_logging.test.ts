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
import type { Store } from './store.ts';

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
  return entries
    .toSorted((a, b) => a.order - b.order)
    .map(({ entry }) => entry);
}

function valuesAtKey(value: unknown, key: string): unknown[] {
  if (Array.isArray(value)) {
    return value.flatMap((item) => valuesAtKey(item, key));
  }
  if (typeof value === 'object' && value !== null) {
    return Object.entries(value).flatMap(([k, v]) =>
      k === key ? [v] : valuesAtKey(v, key)
    );
  }
  return [];
}

function expectHidden(entries: unknown[], keys: string[]): void {
  for (const key of keys) {
    const values = valuesAtKey(entries, key);
    expect(values, key).not.toHaveLength(0);
    expect(new Set(values), key).toEqual(new Set(['[hidden]']));
  }
}

function votedOptionIds(store: Store): string[] {
  return [...store.forEachSheet()].flatMap((sheet) =>
    sheet.type === 'accepted'
      ? sheet.interpretation.flatMap((page) =>
          'votes' in page
            ? Object.values(page.votes).flatMap((contestVotes) =>
                (contestVotes ?? []).map((v) =>
                  typeof v === 'string' ? v : v.id
                )
              )
            : []
        )
      : []
  );
}

async function scanAndGetLogs(
  configureOptions: Parameters<typeof configureApp>[3],
  sheet: SheetOf<GrayImageData>
): Promise<{ entries: unknown[]; voteIds: string[] }> {
  let entries: unknown[] = [];
  let voteIds: string[] = [];
  await withApp(
    async ({
      apiClient,
      mockScanner,
      mockUsbDrive,
      mockAuth,
      logger,
      clock,
      workspace,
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
      voteIds = votedOptionIds(workspace.store);
    }
  );
  return { entries, voteIds };
}

test('logs for scanning a summary ballot', async () => {
  const ballotAuditId = 'b6a0c2d4-5f1e-4c8a-9d3b-7e2f1a0c9b8d';
  const { entries, voteIds } = await scanAndGetLogs(
    { testMode: true, pollingPlaceId: POLLING_PLACE_ID_COMPETE_BMD },
    await ballotImages.completeBmd(ballotAuditId)
  );
  expect(JSON.stringify(entries)).not.toContain(ballotAuditId);
  expect(voteIds).not.toHaveLength(0);
  for (const voteId of voteIds) {
    expect(JSON.stringify(entries)).not.toContain(`"${voteId}"`);
  }
  expectHidden(entries, [
    'ballotAuditId',
    'votes',
    'adjudicationInfo',
    'imagePath',
    'sheetId',
  ]);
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

  const { entries, voteIds } = await scanAndGetLogs(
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
  expect(JSON.stringify(entries)).not.toContain(ballotProps.ballotAuditId);
  for (const voteId of voteIds) {
    expect(JSON.stringify(entries)).not.toContain(`"${voteId}"`);
  }
  expectHidden(entries, [
    'ballotAuditId',
    'votes',
    'markInfo',
    'layout',
    'adjudicationInfo',
    'imagePath',
    'sheetId',
  ]);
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
