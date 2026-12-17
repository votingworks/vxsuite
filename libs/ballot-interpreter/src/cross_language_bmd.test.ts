import { expect, test } from 'vitest';
import fc from 'fast-check';
import {
  type Contest,
  BallotType,
  type BallotStyle,
  type BallotStyleId,
  type Election,
  type VotesDict,
  getContests,
  getBallotStyle,
  type Candidate,
  type YesNoVote,
} from '@votingworks/types';
import {
  decodeSummaryBallotPage,
  encodeSummaryBallotPage,
  type SummaryBallotPage,
  sliceBallotHashForEncoding,
} from '@votingworks/ballot-encoder';
import {
  arbitraryBallotId,
  arbitraryElectionDefinition,
  createElectionDefinition,
} from '@votingworks/test-utils';
import {
  electionCombinedBallotPrimaryFixtures,
  electionTwoPartyPrimaryFixtures,
} from '@votingworks/fixtures';
import { Buffer } from 'node:buffer';
import { assertDefined, throwIllegalValue } from '@votingworks/basics';
import { napi } from './bubble-ballot-ts/napi.ts';
import type {
  BridgeDecodeBmdResult,
  RustCandidateVote,
  RustContestVote,
} from './bubble-ballot-ts/types.ts';

/**
 * Generates votes for a set of contests. For candidate contests, selects up
 * to `seats` named candidates (plus a write-in if there's room and
 * `includeWriteIns` is set). For yes/no contests, picks yes.
 */
function generateVotesForContests(
  contests: readonly Contest[],
  includeWriteIns: boolean
): VotesDict {
  const votes: VotesDict = {};
  for (const contest of contests) {
    switch (contest.type) {
      case 'candidate': {
        const namedCandidates = contest.candidates.filter((c) => !c.isWriteIn);
        const selected = namedCandidates.slice(0, contest.seats);
        if (
          includeWriteIns &&
          contest.allowWriteIns &&
          selected.length < contest.seats
        ) {
          votes[contest.id] = [
            ...selected,
            {
              id: 'write-in-TEST',
              name: 'TEST',
              isWriteIn: true,
            },
          ];
        } else {
          votes[contest.id] = selected;
        }
        break;
      }
      case 'yesno': {
        votes[contest.id] = [contest.options[0].id];
        break;
      }
      case 'straight-party': {
        votes[contest.id] = contest.optionIds.slice(0, 1);
        break;
      }
      default:
        throwIllegalValue(contest);
    }
  }
  return votes;
}

/**
 * Converts a Rust-decoded ballot hash (array of bytes) to the hex string
 * format used by the TypeScript encoder.
 */
function rustBallotHashToHex(bytes: number[]): string {
  return Buffer.from(bytes).toString('hex');
}

/**
 * Simplified vote representation for cross-language comparison: candidate
 * contests map to arrays of candidate IDs, yes/no and straight-party to arrays
 * of option/party IDs.
 */
type NormalizedVotes = Record<string, string | string[]>;

/**
 * Normalizes Rust vote format for comparison. Rust uses discriminated
 * unions: `{ type: "candidate", value: [...] }` and
 * `{ type: "yesNo", value: ["option-id"] }`.
 */
function normalizeRustVotes(
  rustVotes: Record<string, RustContestVote>,
  election: Election,
  ballotStyleId: BallotStyleId
): NormalizedVotes {
  const ballotStyle = getBallotStyle({ ballotStyleId, election });
  if (!ballotStyle) return {};
  const contests = getContests({ ballotStyle, election });

  const normalized: NormalizedVotes = {};
  for (const [contestId, rustVote] of Object.entries(rustVotes)) {
    const contest = contests.find((c) => c.id === contestId);
    if (!contest) continue;

    if (rustVote.type === 'candidate') {
      normalized[contestId] = rustVote.value.map((cv) => cv.candidateId);
    } else {
      normalized[contestId] = rustVote.value;
    }
  }
  return normalized;
}

/**
 * Normalizes TypeScript VotesDict for comparison: candidate votes become
 * arrays of candidate IDs, and yes/no and straight-party votes become arrays of
 * option/party IDs (matching the Rust side).
 */
function normalizeTsVotes(votes: Record<string, unknown>): NormalizedVotes {
  const normalized: NormalizedVotes = {};
  for (const [contestId, vote] of Object.entries(votes)) {
    if (!vote) continue;
    const voteArr = vote as unknown[];
    if (voteArr.length === 0) continue;

    const first = voteArr[0];
    if (typeof first === 'string') {
      // Both straight-party and yesno/measure votes are string[] and stay as
      // arrays (matching the Rust side, which encodes one bit per option).
      normalized[contestId] = voteArr as string[];
    } else if (typeof first === 'object' && first !== null && 'id' in first) {
      normalized[contestId] = voteArr.map((c) => (c as { id: string }).id);
    }
  }
  return normalized;
}

// To replay a failure, set seed and path from the counterexample output:
// e.g. { seed: 736549880, path: "31:0:0:0:0", numRuns: 1 }
const MULTI_PAGE_FC_PARAMS: fc.Parameters<unknown> = { numRuns: 50 };

test('multi-page BMD ballot: TS encode matches Rust decode', async () => {
  await fc.assert(
    fc.asyncProperty(
      arbitraryElectionDefinition(),
      fc.boolean(),
      fc.constantFrom(
        BallotType.Precinct,
        BallotType.Absentee,
        BallotType.Provisional
      ),
      fc.integer({ min: 1, max: 5 }),
      arbitraryBallotId(),
      fc.boolean(),
      async (
        { election, ballotHash },
        isTestMode,
        ballotType,
        totalPages,
        ballotAuditId,
        includeWriteIns
      ) => {
        const ballotStyle = election.ballotStyles[0];
        if (!ballotStyle) return;
        const precinct = election.precincts.find((p) =>
          ballotStyle.precincts.includes(p.id)
        );
        if (!precinct) return;

        const allContests = getContests({ ballotStyle, election });
        if (allContests.length === 0) return;

        // Distribute contests across pages round-robin
        const pages: Array<Contest[]> = Array.from(
          { length: totalPages },
          () => []
        );
        for (const [i, contest] of allContests.entries()) {
          pages[i % totalPages]!.push(contest);
        }

        for (const [pageIdx, pageContests] of pages.entries()) {
          const pageNumber = pageIdx + 1;
          const votes = generateVotesForContests(pageContests, includeWriteIns);

          const page: SummaryBallotPage = {
            ballotHash,
            ballotStyleId: ballotStyle.id,
            precinctId: precinct.id,
            isTestMode,
            ballotType,
            pageNumber,
            totalPages,
            ballotAuditId,
            contests: pageContests,
            votes,
          };

          const encoded = encodeSummaryBallotPage(election, page);

          const result = await napi.decodeBmdBallotData(
            election,
            Buffer.from(encoded)
          );

          expect(rustBallotHashToHex(result.ballotHash)).toEqual(
            sliceBallotHashForEncoding(ballotHash)
          );
          expect(result.ballotStyleId).toEqual(ballotStyle.id);
          expect(result.precinctId).toEqual(precinct.id);
          expect(result.isTestMode).toEqual(isTestMode);
          expect(result.pageNumber).toEqual(pageNumber);
          expect(result.totalPages).toEqual(totalPages);

          const expectedContestIds = pageContests.map((c) => c.id);
          expect(result.contestIds).toEqual(expectedContestIds);

          const rustVotes = normalizeRustVotes(
            result.votes,
            election,
            ballotStyle.id
          );
          const tsVotes = normalizeTsVotes(votes);
          expect(rustVotes).toEqual(tsVotes);
        }
      }
    ),
    MULTI_PAGE_FC_PARAMS
  );
});

/**
 * Converts a hex ballot hash string to the byte array format Rust expects.
 */
function ballotHashToBytes(ballotHash: string): number[] {
  return Array.from(Buffer.from(sliceBallotHashForEncoding(ballotHash), 'hex'));
}

/**
 * Converts TS VotesDict to Rust contest vote format for encoding input.
 */
function tsVotesToRustVotes(
  votes: VotesDict,
  contests: readonly Contest[]
): Record<string, RustContestVote> {
  const rustVotes: Record<string, RustContestVote> = {};
  for (const contest of contests) {
    const vote = votes[contest.id];
    if (!vote) continue;
    const voteArr = vote as unknown[];
    if (voteArr.length === 0) continue;

    switch (contest.type) {
      case 'candidate': {
        const candidates: RustCandidateVote[] = voteArr.map((c) => {
          const candidate = c as Candidate;
          if (candidate.isWriteIn) {
            return {
              type: 'writeInCandidate',
              candidateId: candidate.id,
              name: candidate.name ?? '',
            };
          }
          return {
            type: 'namedCandidate',
            candidateId: candidate.id,
          };
        });
        rustVotes[contest.id] = { type: 'candidate', value: candidates };
        break;
      }
      case 'yesno': {
        const optionIds = voteArr as YesNoVote;
        rustVotes[contest.id] = { type: 'yesNo', value: [...optionIds] };
        break;
      }
      case 'straight-party': {
        const partyIds = voteArr as string[];
        rustVotes[contest.id] = { type: 'straightParty', value: partyIds };
        break;
      }
      default:
        throwIllegalValue(contest);
    }
  }
  return rustVotes;
}

test('multi-page BMD ballot: Rust encode matches TS decode', async () => {
  await fc.assert(
    fc.asyncProperty(
      arbitraryElectionDefinition(),
      fc.boolean(),
      fc.constantFrom(
        BallotType.Precinct,
        BallotType.Absentee,
        BallotType.Provisional
      ),
      fc.integer({ min: 1, max: 5 }),
      arbitraryBallotId(),
      fc.boolean(),
      async (
        electionDefinition,
        isTestMode,
        ballotType,
        totalPages,
        ballotAuditId,
        includeWriteIns
      ) => {
        const { election, ballotHash } = electionDefinition;
        const ballotStyle = election.ballotStyles[0];
        if (!ballotStyle) return;
        const precinct = election.precincts.find((p) =>
          ballotStyle.precincts.includes(p.id)
        );
        if (!precinct) return;

        const allContests = getContests({ ballotStyle, election });
        if (allContests.length === 0) return;

        const pages: Array<Contest[]> = Array.from(
          { length: totalPages },
          () => []
        );
        for (const [i, contest] of allContests.entries()) {
          pages[i % totalPages]!.push(contest);
        }

        for (const [pageIdx, pageContests] of pages.entries()) {
          const pageNumber = pageIdx + 1;
          const votes = generateVotesForContests(pageContests, includeWriteIns);

          const rustRecord: BridgeDecodeBmdResult = {
            ballotHash: ballotHashToBytes(ballotHash),
            ballotStyleId: ballotStyle.id,
            precinctId: precinct.id,
            pageNumber,
            totalPages,
            isTestMode,
            ballotType,
            ballotAuditId,
            contestIds: pageContests.map((c) => c.id),
            votes: tsVotesToRustVotes(votes, pageContests),
          };

          const encoded = await napi.encodeBmdBallotData(election, rustRecord);

          const decoded = decodeSummaryBallotPage(
            electionDefinition,
            new Uint8Array(encoded)
          );

          expect(decoded.metadata.ballotStyleId).toEqual(ballotStyle.id);
          expect(decoded.metadata.precinctId).toEqual(precinct.id);
          expect(decoded.metadata.isTestMode).toEqual(isTestMode);
          expect(decoded.metadata.pageNumber).toEqual(pageNumber);
          expect(decoded.metadata.totalPages).toEqual(totalPages);
          expect(decoded.metadata.contestIds).toEqual(
            pageContests.map((c) => c.id)
          );

          const tsVotes = normalizeTsVotes(votes);
          const decodedVotes = normalizeTsVotes(decoded.votes);
          expect(decodedVotes).toEqual(tsVotes);
        }
      }
    ),
    MULTI_PAGE_FC_PARAMS
  );
});

test("combined ballot primary: TS and Rust agree on a party-less ballot style's contests", async () => {
  const { election, ballotHash } =
    electionCombinedBallotPrimaryFixtures.readElectionDefinition();

  const partyLessStyles = election.ballotStyles.filter(
    (ballotStyle) => ballotStyle.partyId === undefined
  );
  expect(partyLessStyles.length).toBeGreaterThan(0);

  for (const ballotStyle of partyLessStyles) {
    const contests = getContests({ ballotStyle, election });

    // Without party-specific contests on a party-less ballot style, this
    // fixture no longer exercises the divergence.
    expect(
      contests.filter(
        (contest) => contest.type === 'candidate' && contest.partyId
      ).length
    ).toBeGreaterThan(0);

    const precinct = assertDefined(
      election.precincts.find((p) => ballotStyle.precincts.includes(p.id))
    );
    const votes = generateVotesForContests(contests, false);

    const page: SummaryBallotPage = {
      ballotHash,
      ballotStyleId: ballotStyle.id,
      precinctId: precinct.id,
      isTestMode: false,
      ballotType: BallotType.Precinct,
      pageNumber: 1,
      totalPages: 1,
      ballotAuditId: 'combined-primary-audit-id',
      contests: [...contests],
      votes,
    };

    const decoded = await napi.decodeBmdBallotData(
      election,
      Buffer.from(encodeSummaryBallotPage(election, page))
    );

    expect(decoded.contestIds).toEqual(contests.map((contest) => contest.id));
    expect(normalizeRustVotes(decoded.votes, election, ballotStyle.id)).toEqual(
      normalizeTsVotes(votes)
    );
  }
});

test('matching contests for nonpartisan closed primary ballot style', async () => {
  const baseElection = electionTwoPartyPrimaryFixtures.readElection();

  const nonpartisanStyle: BallotStyle = {
    ...baseElection.ballotStyles[0]!,
    groupId: '1-NP',
    id: '1-NP_en',
    languages: ['en'],
    partyId: undefined,
  };

  const { ballotHash, election } = createElectionDefinition({
    ...baseElection,
    // Placing the nonpartisan style first to assert that the combined primary
    // detection is overridden by the explicit `primaryType`.
    ballotStyles: [nonpartisanStyle, ...baseElection.ballotStyles],
    primaryType: 'closed',
  });

  const contests = getContests({ ballotStyle: nonpartisanStyle, election });
  expect(contests.length).toBeGreaterThan(0);
  expect(contests.filter((c) => c.type === 'candidate' && c.partyId)).toEqual(
    []
  );

  const precinctId = assertDefined(nonpartisanStyle.precincts[0]);
  const votes = generateVotesForContests(contests, true);

  const tsEncoded = encodeSummaryBallotPage(election, {
    ballotAuditId: 'nonpartisan-primary-audit-id',
    ballotHash,
    ballotStyleId: nonpartisanStyle.id,
    ballotType: BallotType.Precinct,
    contests: [...contests],
    isTestMode: false,
    pageNumber: 1,
    precinctId,
    totalPages: 1,
    votes,
  });

  const rsDecoded = await napi.decodeBmdBallotData(
    election,
    Buffer.from(tsEncoded)
  );

  expect(rsDecoded.contestIds).toEqual(contests.map((c) => c.id));
  expect(
    normalizeRustVotes(rsDecoded.votes, election, nonpartisanStyle.id)
  ).toEqual(normalizeTsVotes(votes));

  const rsEncoded = await napi.encodeBmdBallotData(election, {
    ballotAuditId: 'nonpartisan-primary-audit-id',
    ballotHash: ballotHashToBytes(ballotHash),
    ballotStyleId: nonpartisanStyle.id,
    ballotType: BallotType.Precinct,
    contestIds: contests.map((c) => c.id),
    isTestMode: false,
    pageNumber: 1,
    precinctId,
    totalPages: 1,
    votes: tsVotesToRustVotes(votes, contests),
  });

  const tsDecoded = decodeSummaryBallotPage(
    { ballotHash, election },
    new Uint8Array(rsEncoded)
  );

  expect(tsDecoded.metadata.contestIds).toEqual(contests.map((c) => c.id));
  expect(normalizeTsVotes(tsDecoded.votes)).toEqual(normalizeTsVotes(votes));
});
