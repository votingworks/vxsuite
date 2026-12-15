import { vi, expect, test } from 'vitest';
import { randomUUID as uuid } from 'node:crypto';
import { mockBaseLogger } from '@votingworks/logging';
import { readElectionCombinedBallotPrimaryDefinition } from '@votingworks/fixtures';
import {
  type BallotMetadata,
  BallotType,
  type CandidateContest,
  type PartyId,
  Tabulation,
  TEST_JURISDICTION,
  type PageInterpretation,
  type VotesDict,
  type YesNoContest,
} from '@votingworks/types';
import { deepEqual } from '@votingworks/basics';
import { Store } from '../store.ts';
import {
  configureStore,
  makeHmpbSheet,
} from '../../test/helpers/shared_helpers.ts';
import { getScannerResults, isBmdPage, isHmpbPage } from './results.ts';

const jurisdiction = TEST_JURISDICTION;
const electionPackageHash = 'test-election-package-hash';

const HMPB_PAGE: PageInterpretation = {
  type: 'InterpretedHmpbPage',
} as unknown as PageInterpretation;

const BMD_PAGE: PageInterpretation = {
  type: 'InterpretedBmdPage',
} as unknown as PageInterpretation;

const BLANK_PAGE: PageInterpretation = { type: 'BlankPage' };

test('isHmpbPage', () => {
  expect(isHmpbPage(HMPB_PAGE)).toEqual(true);
  expect(isHmpbPage(BMD_PAGE)).toEqual(false);
  expect(isHmpbPage(BLANK_PAGE)).toEqual(false);
});

test('isBmdPage', () => {
  expect(isBmdPage(BMD_PAGE)).toEqual(true);
  expect(isBmdPage(HMPB_PAGE)).toEqual(false);
  expect(isBmdPage(BLANK_PAGE)).toEqual(false);
});

test('getScannerResults groups by inferred party for a combined ballot primary', async () => {
  const electionDefinition = readElectionCombinedBallotPrimaryDefinition();
  const { election } = electionDefinition;
  const democraticPartyId = election.parties.find(
    (p) => p.name === 'Democratic'
  )!.id;
  const republicanPartyId = election.parties.find(
    (p) => p.name === 'Republican'
  )!.id;
  const democraticContest = election.contests.find(
    (c): c is CandidateContest =>
      c.type === 'candidate' && c.partyId === democraticPartyId
  )!;
  const republicanContest = election.contests.find(
    (c): c is CandidateContest =>
      c.type === 'candidate' && c.partyId === republicanPartyId
  )!;
  const nonpartisanContest = election.contests.find(
    (c): c is YesNoContest => c.type === 'yesno'
  )!;
  const ballotStyle = election.ballotStyles[0]!;

  const store = Store.memoryStore(mockBaseLogger({ fn: vi.fn }));
  await configureStore(store, {
    electionDefinition,
    jurisdiction,
    electionPackageHash,
  });

  const metadata: BallotMetadata = {
    ballotStyleId: ballotStyle.id,
    ballotType: BallotType.Precinct,
    ballotHash: electionDefinition.ballotHash,
    isTestMode: false,
    precinctId: ballotStyle.precincts[0]!,
  };
  function recordHmpbBallot(frontVotes: VotesDict): void {
    store.setPollingPlaceId('place-1');
    const batchId = store.addBatch();
    store.recordSheet({
      sheetId: uuid(),
      batchId,
      pages: makeHmpbSheet({ metadata, frontVotes }),
      isAccepted: true,
    });
    store.finishBatch({ batchId });
  }

  // Two democratic-only ballots
  recordHmpbBallot({
    [democraticContest.id]: [democraticContest.candidates[0]!.id],
  });
  recordHmpbBallot({
    [democraticContest.id]: [democraticContest.candidates[0]!.id],
  });
  // One republican-only ballot
  recordHmpbBallot({
    [republicanContest.id]: [republicanContest.candidates[0]!.id],
  });
  // One crossover ballot
  recordHmpbBallot({
    [democraticContest.id]: [democraticContest.candidates[0]!.id],
    [republicanContest.id]: [republicanContest.candidates[0]!.id],
    [nonpartisanContest.id]: [nonpartisanContest.options[0].id],
  });
  // One ballot with only nonpartisan votes
  recordHmpbBallot({
    [nonpartisanContest.id]: [nonpartisanContest.options[0].id],
  });

  const results = await getScannerResults({ store });

  function findGroup(partyId: PartyId | Tabulation.NoPartyId) {
    return results.find((r) => deepEqual(r.partyId, partyId));
  }
  expect(findGroup(democraticPartyId)?.cardCounts.hmpb[0]).toEqual(2);
  expect(findGroup(republicanPartyId)?.cardCounts.hmpb[0]).toEqual(1);
  // Crossover and nonpartisan-only ballots end up in the NO_PARTY_ID group.
  // Crossover ballots' partisan votes are voided, but their nonpartisan votes
  // count — both ballots' yes vote on the nonpartisan contest tally here.
  const noPartyGroup = findGroup(Tabulation.NO_PARTY_ID);
  expect(noPartyGroup?.cardCounts.hmpb[0]).toEqual(2);
  expect(noPartyGroup?.contestResults[nonpartisanContest.id]).toMatchObject({
    ballots: 2,
    tallies: expect.objectContaining({
      [nonpartisanContest.options[0].id]: 2,
      [nonpartisanContest.options[1].id]: 0,
    }),
  });
});
