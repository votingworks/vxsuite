import { createHash, randomUUID as uuid } from 'node:crypto';
import { expect, test, vi } from 'vitest';
import {
  AdjudicationReason,
  anyPollingPlace,
  type BallotMetadata,
  BallotType,
  DEFAULT_SYSTEM_SETTINGS,
  type InterpretedHmpbPage,
  mapSheet,
  type PageInterpretationWithFiles,
  type SheetOf,
  TEST_JURISDICTION,
} from '@votingworks/types';
import type { AcceptedSheet, RejectedSheet } from '@votingworks/backend';
import {
  electionGridLayoutNewHampshireTestBallotFixtures,
  makeTemporaryFile,
} from '@votingworks/fixtures';
import { mockBaseLogger } from '@votingworks/logging';
import { importElectionPackageForTest } from '@votingworks/backend/test-utils';
import { asStoredElectionDefinition } from '@votingworks/test-utils';
import { zeroRect } from '../test/fixtures/zero_rect.ts';
import { Store } from './store.ts';
import { configureStore } from '../test/helpers/setup_app.ts';

function sha256(data: string): string {
  return createHash('sha256').update(data).digest('hex');
}

const jurisdiction = TEST_JURISDICTION;
const electionDefinition =
  electionGridLayoutNewHampshireTestBallotFixtures.readElectionDefinition();
const { election, ballotHash } = electionDefinition;
const electionPackageHash = 'test-election-package-hash';

test('get/set election', async () => {
  const store = Store.memoryStore();

  expect(store.getElectionRecord()).toBeUndefined();
  expect(store.hasElection()).toBeFalsy();

  await configureStore(store, {
    electionDefinition,
    jurisdiction,
    electionPackageHash,
  });
  expect(store.getElectionRecord()).toEqual({
    electionDefinition: asStoredElectionDefinition(electionDefinition),
    electionPackageHash,
  });
  expect(store.hasElection()).toBeTruthy();

  store.reset();
  expect(store.getElectionRecord()).toBeUndefined();
});

test('close', () => {
  const store = Store.memoryStore();
  store.close();
  expect(() => store.hasElection()).toThrow(/is closed/);
  expect(() => store.getElectionRecord()).toThrow(/is closed/);
});

test('get/set polling place id', async () => {
  const store = Store.memoryStore();

  // Cannot set a polling place without an election
  expect(() => store.setPollingPlaceId('pp-1')).toThrowError();

  await configureStore(store, {
    electionDefinition,
    jurisdiction,
    electionPackageHash,
  });
  expect(store.getPollingPlaceId()).toBeUndefined();

  store.setPollingPlaceId('pp-1');
  expect(store.getPollingPlaceId()).toEqual('pp-1');

  store.setPollingPlaceId(null);
  expect(store.getPollingPlaceId()).toBeUndefined();
});

test('addBatch stamps the selected polling place id', async () => {
  const store = Store.memoryStore();
  await configureStore(store, {
    electionDefinition,
    jurisdiction,
    electionPackageHash,
  });

  // Once a polling place is selected, subsequent batches are tagged with it
  store.setPollingPlaceId('pp-1');
  const taggedBatchId = store.addBatch();

  const batches = store.getBatches();
  expect(
    batches.find((batch) => batch.id === taggedBatchId)?.pollingPlaceId
  ).toEqual('pp-1');
});

test('get/set test mode', async () => {
  const store = Store.memoryStore();

  // Before setting an election
  expect(store.getTestMode()).toEqual(true);
  expect(() => store.setTestMode(false)).toThrowError();

  await configureStore(store, {
    electionDefinition,
    jurisdiction,
    electionPackageHash,
  });

  // After setting an election
  expect(store.getTestMode()).toEqual(true);

  store.setTestMode(false);
  expect(store.getTestMode()).toEqual(false);

  store.setTestMode(true);
  expect(store.getTestMode()).toEqual(true);
});

test('get/set imprinting status', async () => {
  const store = Store.memoryStore();

  expect(store.getIsImprintingEnabled()).toEqual(true);
  expect(() => store.setIsImprintingEnabled(false)).toThrow(
    'Cannot set imprinting status without an election'
  );

  await configureStore(store, {
    electionDefinition,
    jurisdiction,
    electionPackageHash,
  });
  expect(store.getIsImprintingEnabled()).toEqual(true);

  store.setIsImprintingEnabled(false);
  expect(store.getIsImprintingEnabled()).toEqual(false);

  store.setIsImprintingEnabled(true);
  expect(store.getIsImprintingEnabled()).toEqual(true);
});

test('get/set double feed ejection', async () => {
  const store = Store.memoryStore();

  expect(store.getIsDoubleFeedEjectionEnabled()).toEqual(true);
  expect(() => store.setIsDoubleFeedEjectionEnabled(false)).toThrow(
    'Cannot set double feed ejection without an election'
  );

  await configureStore(store, {
    electionDefinition,
    jurisdiction,
    electionPackageHash,
  });
  expect(store.getIsDoubleFeedEjectionEnabled()).toEqual(true);

  store.setIsDoubleFeedEjectionEnabled(false);
  expect(store.getIsDoubleFeedEjectionEnabled()).toEqual(false);

  store.setIsDoubleFeedEjectionEnabled(true);
  expect(store.getIsDoubleFeedEjectionEnabled()).toEqual(true);
});

test('counts ejected double feeds per batch', async () => {
  const store = Store.memoryStore();
  await configureStore(store, {
    electionDefinition,
    jurisdiction,
    electionPackageHash,
  });
  store.setPollingPlaceId('pp-1');
  const batchId = store.addBatch();
  const otherBatchId = store.addBatch();
  expect(store.getBatch(batchId).ejectedDoubleFeedCount).toBeUndefined();

  store.recordEjectedDoubleFeed(batchId);
  store.recordEjectedDoubleFeed(batchId);
  expect(store.getBatch(batchId).ejectedDoubleFeedCount).toEqual(2);
  expect(store.getBatch(otherBatchId).ejectedDoubleFeedCount).toBeUndefined();
});

test('get/set scanner as backed up', async () => {
  const store = Store.memoryStore();
  await configureStore(store, {
    electionDefinition,
    jurisdiction,
    electionPackageHash,
  });
  expect(store.getScannerBackedUpCvrRevision()).toBeUndefined();
  store.setScannerBackedUp();
  expect(store.getScannerBackedUpCvrRevision()).toEqual(store.getCvrRevision());
});

test('getAllBatchIds includes unfinished and deleted batches', async () => {
  const store = Store.fileStore(
    makeTemporaryFile(),
    makeTemporaryFile(),
    mockBaseLogger({ fn: vi.fn })
  );
  store.reset();
  await configureStore(store, {
    electionDefinition,
    jurisdiction,
    electionPackageHash,
    pollingPlaceId: anyPollingPlace(election).id,
  });
  expect(store.getAllBatchIds()).toEqual([]);

  const finishedBatchId = store.addBatch();
  store.finishBatch(finishedBatchId);
  const deletedBatchId = store.addBatch();
  store.finishBatch(deletedBatchId);
  store.deleteBatch(deletedBatchId);
  const unfinishedBatchId = store.addBatch();

  expect(store.getAllBatchIds().sort()).toEqual(
    [finishedBatchId, deletedBatchId, unfinishedBatchId].sort()
  );
});

test('batch cleanup works correctly', async () => {
  const dbFile = makeTemporaryFile();
  const store = Store.fileStore(
    dbFile,
    makeTemporaryFile(),
    mockBaseLogger({ fn: vi.fn })
  );

  store.reset();

  await configureStore(store, {
    electionDefinition,
    jurisdiction,
    electionPackageHash,
    pollingPlaceId: anyPollingPlace(election).id,
  });
  const firstBatchId = store.addBatch();
  store.addBatch();
  store.finishBatch(firstBatchId);
  store.cleanupIncompleteBatches();

  const batches = store.getBatches();
  expect(batches).toHaveLength(1);
  expect(batches[0]!.id).toEqual(firstBatchId);
  expect(batches[0]!.batchNumber).toEqual(1);
  expect(batches[0]!.label).toEqual('Batch 1');

  const thirdBatchId = store.addBatch();
  store.addBatch();
  store.finishBatch(thirdBatchId);
  store.cleanupIncompleteBatches();
  const updatedBatches = store.getBatches();
  expect(
    [...updatedBatches].sort((a, b) => a.label.localeCompare(b.label))
  ).toEqual([
    expect.objectContaining({
      id: firstBatchId,
      batchNumber: 1,
      label: 'Batch 1',
    }),
    expect.objectContaining({
      id: thirdBatchId,
      batchNumber: 2,
      label: 'Batch 2',
    }),
  ]);
});

test('cleanupIncompleteBatches reports the discarded batches and sheets', async () => {
  const store = Store.memoryStore();
  await configureStore(store, {
    electionDefinition,
    jurisdiction,
    electionPackageHash,
    pollingPlaceId: anyPollingPlace(election).id,
  });

  function unreadableSheet(): SheetOf<PageInterpretationWithFiles> {
    return [
      { imagePath: uuid(), interpretation: { type: 'UnreadablePage' } },
      { imagePath: uuid(), interpretation: { type: 'UnreadablePage' } },
    ];
  }

  expect(store.cleanupIncompleteBatches()).toEqual({
    batchCount: 0,
    sheetCount: 0,
  });

  const finishedBatchId = store.addBatch();
  store.addSheet(uuid(), finishedBatchId, unreadableSheet());
  store.finishBatch(finishedBatchId);

  const incompleteBatchId = store.addBatch();
  store.addSheet(uuid(), incompleteBatchId, unreadableSheet());
  store.addSheet(uuid(), incompleteBatchId, unreadableSheet());
  const deletedSheetId = uuid();
  store.addSheet(deletedSheetId, incompleteBatchId, unreadableSheet());
  store.deleteSheet(deletedSheetId);
  store.addBatch();

  expect(store.cleanupIncompleteBatches()).toEqual({
    batchCount: 2,
    sheetCount: 2,
  });
  expect(store.getAllBatchIds()).toEqual([finishedBatchId]);
});

test('discardBatch hard-deletes the batch and its sheets', async () => {
  const store = Store.memoryStore();
  await configureStore(store, {
    electionDefinition,
    jurisdiction,
    electionPackageHash,
    pollingPlaceId: anyPollingPlace(election).id,
  });
  store.setTestMode(false);

  const savedBatchId = store.addBatch();
  store.addSheet(uuid(), savedBatchId, [
    {
      imagePath: '/tmp/saved-front.png',
      interpretation: { type: 'UnreadablePage' },
    },
    {
      imagePath: '/tmp/saved-back.png',
      interpretation: { type: 'UnreadablePage' },
    },
  ]);
  store.finishBatch(savedBatchId);
  store.setScannerBackedUp();
  expect(store.getCanUnconfigure()).toEqual(true);

  const discardedBatchId = store.addBatch();
  expect(store.getBatch(discardedBatchId).batchNumber).toEqual(2);
  store.addSheet(uuid(), discardedBatchId, [
    {
      imagePath: '/tmp/discarded-front.png',
      interpretation: { type: 'UnreadablePage' },
    },
    {
      imagePath: '/tmp/discarded-back.png',
      interpretation: { type: 'UnreadablePage' },
    },
  ]);
  expect(store.getBallotsCounted()).toEqual(2);

  store.discardBatch(discardedBatchId);
  expect(store.getBatches().map((batch) => batch.id)).toEqual([savedBatchId]);
  expect(store.getBallotsCounted()).toEqual(1);
  expect([...store.forEachSheet()]).toHaveLength(1);
  expect(store.getCanUnconfigure()).toEqual(true);

  // Batch number is reused after discarding a batch
  const nextBatchId = store.addBatch();
  expect(store.getBatch(nextBatchId).batchNumber).toEqual(2);
  expect(store.getBatch(nextBatchId).label).toEqual('Batch 2');
  store.finishBatch(nextBatchId);
  expect(() => store.discardBatch(nextBatchId)).toThrow(
    'cannot discard finished batch'
  );

  store.deleteBatch(nextBatchId);
  expect(store.getBatch(store.addBatch()).batchNumber).toEqual(3);
});

test('getBatches', async () => {
  const store = Store.memoryStore();
  await configureStore(store, {
    electionDefinition,
    jurisdiction,
    electionPackageHash,
    pollingPlaceId: anyPollingPlace(election).id,
  });

  // Create a batch and add a sheet to it
  const batchId = store.addBatch();
  const sheetId = uuid();
  store.addSheet(sheetId, batchId, [
    {
      imagePath: '/tmp/front-page.png',
      interpretation: {
        type: 'UnreadablePage',
      },
    },
    {
      imagePath: '/tmp/back-page.png',
      interpretation: {
        type: 'UnreadablePage',
      },
    },
  ]);

  // Add a second sheet
  const sheetId2 = uuid();
  store.addSheet(sheetId2, batchId, [
    {
      imagePath: '/tmp/front-page2.png',
      interpretation: {
        type: 'UnreadablePage',
      },
    },
    {
      imagePath: '/tmp/back-page2.png',
      interpretation: {
        type: 'UnreadablePage',
      },
    },
  ]);
  let batches = store.getBatches();
  expect(batches).toHaveLength(1);
  expect(batches[0]!.count).toEqual(2);

  // Delete one of the sheets
  store.deleteSheet(sheetId);
  batches = store.getBatches();
  expect(batches).toHaveLength(1);
  expect(batches[0]!.count).toEqual(1);

  // Delete the last sheet, then confirm that store.getBatches() results still include the batch
  store.deleteSheet(sheetId2);
  batches = store.getBatches();
  expect(batches).toHaveLength(1);
  expect(batches[0]!.count).toEqual(0);

  // Confirm that batches marked as deleted are not included
  store.deleteBatch(batchId);
  batches = store.getBatches();
  expect(batches).toHaveLength(0);
});

test('markBatchesRemovedFromAdmin', async () => {
  const store = Store.memoryStore();
  await configureStore(store, {
    electionDefinition,
    jurisdiction,
    electionPackageHash,
    pollingPlaceId: anyPollingPlace(election).id,
  });
  const sentBatchId = store.addBatch();
  store.setBatchSentToAdmin(sentBatchId);
  const unsentBatchId = store.addBatch();
  const earlierHeartbeat = Date.now() - 5_000;
  const laterHeartbeat = Date.now() + 5_000;

  // A heartbeat sent before the batch was sent can't know about it yet
  expect(store.markBatchesRemovedFromAdmin([], earlierHeartbeat)).toEqual([]);
  // The host holds the batch
  expect(
    store.markBatchesRemovedFromAdmin([sentBatchId], laterHeartbeat)
  ).toEqual([]);
  expect(store.getBatch(sentBatchId).removedFromAdminAt).toBeUndefined();

  // A later heartbeat reports the host doesn't hold it; unsent batches are
  // never involved
  expect(store.markBatchesRemovedFromAdmin([], laterHeartbeat)).toEqual([
    { id: sentBatchId, label: store.getBatch(sentBatchId).label },
  ]);
  expect(store.getBatch(sentBatchId).removedFromAdminAt).toBeDefined();
  expect(store.getBatch(unsentBatchId).removedFromAdminAt).toBeUndefined();

  // Already marked, so not reported again
  expect(store.markBatchesRemovedFromAdmin([], laterHeartbeat)).toEqual([]);

  // Sending the batch again clears the mark
  store.setBatchUnsentToAdmin(sentBatchId);
  expect(store.getBatch(sentBatchId).removedFromAdminAt).toBeUndefined();
});

test('canUnconfigure in test mode', async () => {
  const store = Store.memoryStore();
  await configureStore(store, {
    electionDefinition,
    jurisdiction,
    electionPackageHash,
    pollingPlaceId: anyPollingPlace(election).id,
  });
  store.setTestMode(true);

  // With an unexported batch, we should be able to unconfigure the machine in test mode
  store.addBatch();
  expect(store.getCanUnconfigure()).toEqual(true);
});

test('canUnconfigure not in test mode', async () => {
  const store = Store.memoryStore();
  await configureStore(store, {
    electionDefinition,
    jurisdiction,
    electionPackageHash,
    pollingPlaceId: anyPollingPlace(election).id,
  });
  store.setTestMode(false);

  // Can unconfigure if no batches added
  expect(store.getCanUnconfigure()).toEqual(true);

  // Create a batch
  const batchId = store.addBatch();

  // Can unconfigure if only empty batches added
  expect(store.getCanUnconfigure()).toEqual(true);

  // Cannot unconfigure after new sheet added
  const sheetId = uuid();
  store.addSheet(sheetId, batchId, [
    {
      imagePath: '/tmp/front-page.png',
      interpretation: {
        type: 'UnreadablePage',
      },
    },
    {
      imagePath: '/tmp/back-page.png',
      interpretation: {
        type: 'UnreadablePage',
      },
    },
  ]);
  expect(store.getCanUnconfigure()).toEqual(false);
  store.setScannerBackedUp();
  expect(store.getCanUnconfigure()).toEqual(true);

  // Setup second batch with second sheet
  const batchId2 = store.addBatch();
  store.addSheet(uuid(), batchId2, [
    {
      imagePath: '/tmp/front-page2.png',
      interpretation: {
        type: 'UnreadablePage',
      },
    },
    {
      imagePath: '/tmp/back-page2.png',
      interpretation: {
        type: 'UnreadablePage',
      },
    },
  ]);
  expect(store.getCanUnconfigure()).toEqual(false);
  store.setScannerBackedUp();
  expect(store.getCanUnconfigure()).toEqual(true);

  // Setup third batch with third sheet
  const batchId3 = store.addBatch();
  const sheetId3 = uuid();
  store.addSheet(sheetId3, batchId3, [
    {
      imagePath: '/tmp/front-page3.png',
      interpretation: {
        type: 'UnreadablePage',
      },
    },
    {
      imagePath: '/tmp/back-page3.png',
      interpretation: {
        type: 'UnreadablePage',
      },
    },
  ]);
  expect(store.getCanUnconfigure()).toEqual(false);
  store.setScannerBackedUp();
  expect(store.getCanUnconfigure()).toEqual(true);

  // Cannot unconfigure after sheet deleted
  store.deleteSheet(sheetId);
  expect(store.getCanUnconfigure()).toEqual(false);
  store.setScannerBackedUp();
  expect(store.getCanUnconfigure()).toEqual(true);

  // Can unconfigure after empty batch deleted
  store.deleteBatch(batchId);
  expect(store.getCanUnconfigure()).toEqual(true);

  // Cannot unconfigure after non-empty batch deleted
  store.deleteBatch(batchId2);
  expect(store.getCanUnconfigure()).toEqual(false);
  store.setScannerBackedUp();
  expect(store.getCanUnconfigure()).toEqual(true);

  // Can unconfigure if no counted ballots
  store.deleteSheet(sheetId3);
  expect(store.getCanUnconfigure()).toEqual(true);
});

const metadata: BallotMetadata = {
  ballotHash,
  ballotStyleId: '12',
  precinctId: '23',
  isTestMode: false,
  ballotType: BallotType.Precinct,
};
const sheetWithFiles: SheetOf<PageInterpretationWithFiles> = [
  {
    imagePath: '/front.png',
    interpretation: {
      type: 'InterpretedHmpbPage',
      votes: {},
      markInfo: {
        ballotSize: { width: 800, height: 1000 },
        marks: [
          // needs at least one mark to avoid being an empty ballot
          {
            type: 'candidate',
            contestId: 'contest-1',
            optionId: 'candidate-1',
            score: 0.95,
            scoredOffset: { x: 0, y: 0 },
            bounds: zeroRect,
            target: {
              bounds: zeroRect,
              inner: zeroRect,
            },
          },
        ],
      },
      metadata: {
        ...metadata,
        pageNumber: 1,
      },
      adjudicationInfo: {
        requiresAdjudication: false,
        enabledReasons: [],
        enabledReasonInfos: [],
        ignoredReasonInfos: [],
      },
      layout: {
        pageSize: { width: 0, height: 0 },
        metadata: {
          ...metadata,
          pageNumber: 1,
        },
        contests: [],
      },
    },
  },
  {
    imagePath: '/back.png',
    interpretation: {
      type: 'InterpretedHmpbPage',
      votes: {},
      markInfo: {
        ballotSize: { width: 800, height: 1000 },
        marks: [],
      },
      metadata: {
        ...metadata,
        pageNumber: 2,
      },
      adjudicationInfo: {
        requiresAdjudication: false,
        enabledReasons: [],
        enabledReasonInfos: [],
        ignoredReasonInfos: [],
      },
      layout: {
        pageSize: { width: 0, height: 0 },
        metadata: {
          ...metadata,
          pageNumber: 2,
        },
        contests: [],
      },
    },
  },
];
test('iterating over sheets', async () => {
  const store = Store.memoryStore();
  await configureStore(store, {
    electionDefinition:
      electionGridLayoutNewHampshireTestBallotFixtures.readElectionDefinition(),
    jurisdiction,
    electionPackageHash,
    pollingPlaceId: anyPollingPlace(election).id,
  });

  expect(Array.from(store.forEachAcceptedSheet())).toEqual([]);
  expect(Array.from(store.forEachSheet())).toEqual([]);

  // Add and retrieve an accepted sheet
  const batchId = store.addBatch();
  const sheet1Id = uuid();
  store.addSheet(sheet1Id, batchId, [
    { ...sheetWithFiles[0], imagePath: '1-front.jpg' },
    { ...sheetWithFiles[1], imagePath: '1-back.jpg' },
  ]);
  const expectedSheet1: AcceptedSheet = {
    type: 'accepted',
    id: sheet1Id,
    batchId,
    ballotAuditId: undefined,
    interpretation: mapSheet(sheetWithFiles, (page) => page.interpretation),
    frontImagePath: '1-front.jpg',
    backImagePath: '1-back.jpg',
    indexInBatch: 1,
  };
  expect(Array.from(store.forEachAcceptedSheet())).toEqual([expectedSheet1]);
  expect(Array.from(store.forEachSheet())).toEqual([expectedSheet1]);
  expect(store.getSheetInterpretation(sheet1Id)).toEqual(
    expectedSheet1.interpretation
  );

  // Add and retrieve a rejected sheet
  const sheet2Id = uuid();
  store.addSheet(
    sheet2Id,
    batchId,
    [
      { ...sheetWithFiles[0], imagePath: '2-front.jpg' },
      { ...sheetWithFiles[1], imagePath: '2-back.jpg' },
    ],
    `${batchId}_0002`
  );
  store.deleteSheet(sheet2Id);
  const expectedSheet2: RejectedSheet = {
    type: 'rejected',
    id: sheet2Id,
    ballotAuditId: `${batchId}_0002`,
    frontImagePath: '2-front.jpg',
    backImagePath: '2-back.jpg',
  };
  expect(Array.from(store.forEachAcceptedSheet())).toEqual([expectedSheet1]);
  expect(Array.from(store.forEachSheet())).toEqual([
    expectedSheet1,
    expectedSheet2,
  ]);

  // Add and retrieve an accepted adjudicated sheet
  const sheet3Id = uuid();
  const interpretationRequiringAdjudication: InterpretedHmpbPage = {
    ...(sheetWithFiles[0].interpretation as InterpretedHmpbPage),
    adjudicationInfo: {
      requiresAdjudication: true,
      enabledReasons: [AdjudicationReason.Overvote],
      enabledReasonInfos: [],
      ignoredReasonInfos: [],
    },
  };
  store.addSheet(sheet3Id, batchId, [
    {
      ...sheetWithFiles[0],
      imagePath: '3-front.jpg',
      interpretation: interpretationRequiringAdjudication,
    },
    { ...sheetWithFiles[1], imagePath: '3-back.jpg' },
  ]);
  const expectedSheet3: AcceptedSheet = {
    type: 'accepted',
    id: sheet3Id,
    batchId,
    interpretation: [
      interpretationRequiringAdjudication,
      sheetWithFiles[1].interpretation,
    ],
    frontImagePath: '3-front.jpg',
    backImagePath: '3-back.jpg',
    indexInBatch: 2,
  };
  expect(Array.from(store.forEachAcceptedSheet())).toEqual([
    expectedSheet1,
    expectedSheet3,
  ]);
  expect(Array.from(store.forEachSheet())).toEqual([
    expectedSheet1,
    expectedSheet2,
    { ...expectedSheet3, indexInBatch: 3 },
  ]);

  // Mark batch as deleted
  store.deleteBatch(batchId);
  expect(Array.from(store.forEachAcceptedSheet())).toEqual([]);
  expect(Array.from(store.forEachSheet())).toEqual([]);
});

test('iterating over each accepted sheet includes correct batch sequence id', async () => {
  const store = Store.memoryStore();
  await configureStore(store, {
    electionDefinition,
    jurisdiction,
    electionPackageHash,
    pollingPlaceId: anyPollingPlace(election).id,
  });

  // the filenames must be unique in the database so, to insert multiple sheets
  // for this test we must include random filenames with the fixture
  function generateSheet(): SheetOf<PageInterpretationWithFiles> {
    return [
      {
        ...sheetWithFiles[0],
        imagePath: uuid(),
      },
      {
        ...sheetWithFiles[1],
        imagePath: uuid(),
      },
    ];
  }

  const batch1Id = store.addBatch();
  const batch1Sheet1Id = uuid();
  store.addSheet(batch1Sheet1Id, batch1Id, generateSheet());
  const batch1Sheet2Id = uuid();
  store.addSheet(batch1Sheet2Id, batch1Id, generateSheet());
  const batch1Sheet3Id = uuid();
  store.addSheet(batch1Sheet3Id, batch1Id, generateSheet());
  store.finishBatch(batch1Id);

  const batch2Id = store.addBatch();
  const batch2Sheet1Id = uuid();
  store.addSheet(batch2Sheet1Id, batch2Id, generateSheet());
  store.finishBatch(batch2Id);

  const batch3Id = store.addBatch();
  const batch3Sheet1Id = uuid();
  store.addSheet(batch3Sheet1Id, batch3Id, generateSheet());
  const batch3Sheet2Id = uuid();
  store.addSheet(batch3Sheet2Id, batch3Id, generateSheet());
  store.finishBatch(batch3Id);

  const acceptedSheets = Array.from(store.forEachAcceptedSheet());
  expect(acceptedSheets).toHaveLength(6);
  const expectedAcceptedSheets: Array<
    [id: string, batchId: string, indexInBatch: number]
  > = [
    [batch1Sheet1Id, batch1Id, 1],
    [batch1Sheet2Id, batch1Id, 2],
    [batch1Sheet3Id, batch1Id, 3],
    [batch2Sheet1Id, batch2Id, 1],
    [batch3Sheet1Id, batch3Id, 1],
    [batch3Sheet2Id, batch3Id, 2],
  ];
  for (const expectedAcceptedSheet of expectedAcceptedSheets) {
    expect(acceptedSheets).toMatchObject(
      expect.arrayContaining([
        expect.objectContaining({
          id: expectedAcceptedSheet[0],
          batchId: expectedAcceptedSheet[1],
          indexInBatch: expectedAcceptedSheet[2],
        }),
      ])
    );
  }
});

test('resetElectionSession', async () => {
  const dbFile = makeTemporaryFile();
  const store = Store.fileStore(
    dbFile,
    makeTemporaryFile(),
    mockBaseLogger({ fn: vi.fn })
  );
  await configureStore(store, {
    electionDefinition,
    jurisdiction,
    electionPackageHash,
    pollingPlaceId: anyPollingPlace(election).id,
  });

  store.addBatch();
  store.addBatch();
  expect(
    store
      .getBatches()
      .map((batch) => batch.label)
      .sort((a, b) => a.localeCompare(b))
  ).toEqual(['Batch 1', 'Batch 2']);

  store.setScannerBackedUp();

  store.resetElectionSession();

  // resetElectionSession should reset election session state
  expect(store.getScannerBackedUpCvrRevision()).toBeUndefined();
  expect(store.getCvrRevision()).toEqual(0);

  // resetElectionSession should clear all batches
  expect(store.getBatches()).toEqual([]);

  // Batch numbering sequence should reset
  store.addBatch();
  store.addBatch();
  expect(
    store
      .getBatches()
      .map((batch) => batch.label)
      .sort((a, b) => a.localeCompare(b))
  ).toEqual(['Batch 1', 'Batch 2']);
});

test('getBallotsCounted', async () => {
  const store = Store.memoryStore();
  await configureStore(store, {
    electionDefinition,
    jurisdiction,
    electionPackageHash,
    pollingPlaceId: anyPollingPlace(election).id,
  });

  expect(store.getBallotsCounted()).toEqual(0);

  // Create a batch and add a sheet to it
  const batchId = store.addBatch();
  store.addSheet(uuid(), batchId, [
    {
      imagePath: '/tmp/front-page.png',
      interpretation: {
        type: 'UnreadablePage',
      },
    },
    {
      imagePath: '/tmp/back-page.png',
      interpretation: {
        type: 'UnreadablePage',
      },
    },
  ]);

  expect(store.getBallotsCounted()).toEqual(1);
  store.finishBatch(batchId);
  expect(store.getBallotsCounted()).toEqual(1);

  // Create a second batch and add a second and third sheet
  const batch2Id = store.addBatch();
  store.addSheet(uuid(), batch2Id, [
    {
      imagePath: '/tmp/front-page2.png',
      interpretation: {
        type: 'UnreadablePage',
      },
    },
    {
      imagePath: '/tmp/back-page2.png',
      interpretation: {
        type: 'UnreadablePage',
      },
    },
  ]);

  expect(store.getBallotsCounted()).toEqual(2);

  const sheetId3 = uuid();
  store.addSheet(sheetId3, batch2Id, [
    {
      imagePath: '/tmp/front-page3.png',
      interpretation: {
        type: 'UnreadablePage',
      },
    },
    {
      imagePath: '/tmp/back-page3.png',
      interpretation: {
        type: 'UnreadablePage',
      },
    },
  ]);

  expect(store.getBallotsCounted()).toEqual(3);
  store.finishBatch(batch2Id);
  expect(store.getBallotsCounted()).toEqual(3);

  // Delete one of the sheets
  store.deleteSheet(sheetId3);
  expect(store.getBallotsCounted()).toEqual(2);

  // Delete one of the batches
  store.deleteBatch(batchId);
  expect(store.getBallotsCounted()).toEqual(1);
});

test('systemSettings can set/get', async () => {
  const store = Store.memoryStore();
  expect(store.getSystemSettings()).toBeUndefined();
  const systemSettings = DEFAULT_SYSTEM_SETTINGS;
  await configureStore(store, { electionDefinition, systemSettings });
  const systemSettingsInStore = store.getSystemSettings();
  expect(systemSettingsInStore).toEqual(DEFAULT_SYSTEM_SETTINGS);
});

test('getCastVoteRecordRootHash, updateCastVoteRecordHashes, and clearCastVoteRecordHashes', () => {
  const store = Store.memoryStore();

  // Just test that the store has been wired properly. Rely on libs/auth tests for more detailed
  // coverage of hashing logic.
  expect(store.getCastVoteRecordRootHash()).toEqual('');
  store.updateCastVoteRecordHashes(
    'abcd1234-0000-0000-0000-000000000000',
    sha256('')
  );
  expect(store.getCastVoteRecordRootHash()).toEqual(
    sha256(sha256(sha256(sha256(''))))
  );
  store.clearCastVoteRecordHashes();
  expect(store.getCastVoteRecordRootHash()).toEqual('');
});

test('canUnconfigure requires backing up sheets added during a backup', async () => {
  const store = Store.memoryStore();
  await configureStore(store, {
    electionDefinition,
    jurisdiction,
    electionPackageHash,
    pollingPlaceId: anyPollingPlace(election).id,
  });
  store.setTestMode(false);
  const batchId = store.addBatch();
  store.addSheet(uuid(), batchId, [
    {
      imagePath: '/tmp/front-1.png',
      interpretation: { type: 'UnreadablePage' },
    },
    {
      imagePath: '/tmp/back-1.png',
      interpretation: { type: 'UnreadablePage' },
    },
  ]);

  const cvrRevisionAtBackupStart = store.getCvrRevision();
  store.addSheet(uuid(), batchId, [
    {
      imagePath: '/tmp/front-2.png',
      interpretation: { type: 'UnreadablePage' },
    },
    {
      imagePath: '/tmp/back-2.png',
      interpretation: { type: 'UnreadablePage' },
    },
  ]);
  store.setScannerBackedUp(cvrRevisionAtBackupStart);
  expect(store.getCanUnconfigure()).toEqual(false);

  store.setScannerBackedUp();
  expect(store.getCanUnconfigure()).toEqual(true);
});

test('an imported package without an election session is not configured', async () => {
  const store = Store.memoryStore();
  await importElectionPackageForTest(store.getElectionPackageStore(), {
    electionDefinition,
  });

  expect(store.hasElection()).toEqual(false);
  expect(store.getElectionRecord()).toBeUndefined();
  expect(store.getElectionKey()).toBeUndefined();
});
