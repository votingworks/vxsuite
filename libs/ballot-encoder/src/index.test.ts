import { expect, test } from 'vitest';
import {
  readElectionGeneralDefinition as readElectionDefinition,
  readElectionStraightPartyDefinition,
  readElectionTwoPartyPrimaryDefinition,
} from '@votingworks/fixtures';
import {
  BallotType,
  BallotTypeMaximumValue,
  type Candidate,
  type CandidateContest,
  type Election,
  getContests,
  type HmpbBallotPageMetadata,
  LATEST_SOFTWARE_VERSION,
  vote,
  type VotesDict,
} from '@votingworks/types';
import {
  decodeBallotHash,
  isVxBallot,
  BALLOT_HASH_ENCODING_LENGTH,
  BubbleBallotPreludeV4p0,
  HexEncoding,
  SummaryBallotPrelude,
  sliceBallotHashForEncoding,
  encodeHmpbBallotPageMetadata,
  encodeSummaryBallotPage,
  encodeSummaryBallotPageInto,
  decodeSummaryBallotPage,
  type SummaryBallotPage,
} from './index.ts';
import { BitReader, BitWriter } from './bits/index.ts';

test('sliceBallotHashForEncoding', () => {
  expect(sliceBallotHashForEncoding('0000000000000000000000000')).toEqual(
    '00000000000000000000'
  );
});

test('can detect an encoded ballot', () => {
  expect(isVxBallot(Uint8Array.of(...SummaryBallotPrelude))).toEqual(true);
  expect(isVxBallot(Uint8Array.of())).toEqual(false);
  expect(isVxBallot(Uint8Array.of(0, ...SummaryBallotPrelude))).toEqual(false);
  expect(
    isVxBallot(Uint8Array.of(...SummaryBallotPrelude.slice(0, -2)))
  ).toEqual(false);
});

test('fails to find the ballot hash with garbage data', () => {
  expect(decodeBallotHash(Uint8Array.of(1, 2, 3))).toBeUndefined();
});

test('encode HMPB ballot page metadata', () => {
  const electionDefinition = readElectionDefinition();
  const { election } = electionDefinition;
  const ballotMetadata: HmpbBallotPageMetadata = {
    ballotHash: electionDefinition.ballotHash,
    precinctId: election.ballotStyles[0]!.precincts[0]!,
    ballotStyleId: election.ballotStyles[0]!.id,
    pageNumber: 3,
    isTestMode: true,
    ballotType: BallotType.Precinct,
    ballotAuditId: 'test-ballot-audit-id',
  };

  const encoded = encodeHmpbBallotPageMetadata(
    election,
    ballotMetadata,
    LATEST_SOFTWARE_VERSION
  );

  // We can at least verify that the ballot hash decodes from the encoded
  // metadata. There is no public HMPB metadata decoder in ballot-encoder.
  expect(decodeBallotHash(encoded)).toEqual(
    sliceBallotHashForEncoding(ballotMetadata.ballotHash)
  );
});

test('encode HMPB ballot page metadata without a ballot audit id', () => {
  const electionDefinition = readElectionDefinition();
  const { election } = electionDefinition;
  const ballotMetadata: HmpbBallotPageMetadata = {
    ballotHash: electionDefinition.ballotHash,
    precinctId: election.ballotStyles[0]!.precincts[0]!,
    ballotStyleId: election.ballotStyles[0]!.id,
    pageNumber: 3,
    isTestMode: true,
    ballotType: BallotType.Precinct,
  };

  const encoded = encodeHmpbBallotPageMetadata(
    election,
    ballotMetadata,
    LATEST_SOFTWARE_VERSION
  );

  expect(decodeBallotHash(encoded)).toEqual(
    sliceBallotHashForEncoding(ballotMetadata.ballotHash)
  );
});

test('encode HMPB ballot page metadata with bad precinct fails', () => {
  const electionDefinition = readElectionDefinition();
  const { election, ballotHash } = electionDefinition;
  const ballotMetadata: HmpbBallotPageMetadata = {
    ballotHash,
    precinctId: 'SanDimas', // not an actual precinct ID
    ballotStyleId: election.ballotStyles[0]!.id,
    pageNumber: 3,
    isTestMode: true,
    ballotType: BallotType.Precinct,
  };

  expect(() =>
    encodeHmpbBallotPageMetadata(
      election,
      ballotMetadata,
      LATEST_SOFTWARE_VERSION
    )
  ).toThrowError('precinct ID not found: SanDimas');
});

test('encode HMPB ballot page metadata with bad ballot style fails', () => {
  const electionDefinition = readElectionDefinition();
  const { election, ballotHash } = electionDefinition;
  const ballotMetadata: HmpbBallotPageMetadata = {
    ballotHash,
    precinctId: election.ballotStyles[0]!.precincts[0]!,
    ballotStyleId: '42', // not a good ballot style
    pageNumber: 3,
    isTestMode: true,
    ballotType: BallotType.Precinct,
  };

  expect(() =>
    encodeHmpbBallotPageMetadata(
      election,
      ballotMetadata,
      LATEST_SOFTWARE_VERSION
    )
  ).toThrowError('ballot style ID not found: 42');
});

test('encode HMPB ballot page metadata - v4.0', () => {
  const electionDefinition = readElectionDefinition();
  const { election } = electionDefinition;
  const ballotMetadata: HmpbBallotPageMetadata = {
    ballotHash: electionDefinition.ballotHash,
    precinctId: election.ballotStyles[0]!.precincts[0]!,
    ballotStyleId: election.ballotStyles[0]!.id,
    pageNumber: 3,
    isTestMode: true,
    ballotType: BallotType.Precinct,
    ballotAuditId: 'test-ballot-audit-id',
  };

  const encodedV40 = encodeHmpbBallotPageMetadata(
    election,
    ballotMetadata,
    'v4.0'
  );
  const encodedLatest = encodeHmpbBallotPageMetadata(
    election,
    ballotMetadata,
    LATEST_SOFTWARE_VERSION
  );

  // v4.0 uses the `V P 2` prelude; the latest format uses `V B 1`.
  expect(Array.from(encodedV40.slice(0, 3))).toEqual([86, 80, 2]);
  expect([...BubbleBallotPreludeV4p0]).toEqual([86, 80, 2]);
  expect(Array.from(encodedV40)).not.toEqual(Array.from(encodedLatest));

  // Independently decode the v4.0 encoded data with literal field widths and
  // confirm every field round-trips.
  const bits = new BitReader(encodedV40);
  expect(bits.skipUint8(86, 80, 2)).toEqual(true);
  expect(
    bits.readString({
      encoding: HexEncoding,
      length: BALLOT_HASH_ENCODING_LENGTH,
    })
  ).toEqual(sliceBallotHashForEncoding(ballotMetadata.ballotHash));
  const precinctIndex = election.precincts.findIndex(
    (p) => p.id === ballotMetadata.precinctId
  );
  const ballotStyleIndex = election.ballotStyles.findIndex(
    (bs) => bs.id === ballotMetadata.ballotStyleId
  );
  expect(bits.readUint({ max: 8191 })).toEqual(precinctIndex);
  expect(bits.readUint({ max: 8191 })).toEqual(ballotStyleIndex);
  expect(bits.readUint({ max: 30 })).toEqual(3);
  expect(bits.readBoolean()).toEqual(true); // isTestMode
  expect(bits.readUint({ max: BallotTypeMaximumValue })).toEqual(
    Object.values(BallotType).indexOf(BallotType.Precinct)
  );
  expect(bits.readBoolean()).toEqual(true); // ballotAuditId present
  expect(bits.readString()).toEqual('test-ballot-audit-id');
});

// Multi-page summary ballot tests

test('multi-page summary ballot is detected as VX ballot', () => {
  const electionDefinition = readElectionDefinition();
  const { election, ballotHash } = electionDefinition;
  const ballotStyle = election.ballotStyles[0]!;
  const precinct = election.precincts[0]!;
  const contests = getContests({ election, ballotStyle });

  const page: SummaryBallotPage = {
    ballotHash,
    ballotStyleId: ballotStyle.id,
    precinctId: precinct.id,
    isTestMode: false,
    ballotType: BallotType.Precinct,
    pageNumber: 1,
    totalPages: 2,
    ballotAuditId: 'test-audit-id-123',
    contests: contests.slice(0, 5), // first 5 contests
    votes: vote(contests.slice(0, 5), {}),
  };

  const encoded = encodeSummaryBallotPage(election, page);
  expect(isVxBallot(encoded)).toEqual(true);
});

test('encodes & decodes multi-page summary ballot with empty votes', () => {
  const electionDefinition = readElectionDefinition();
  const { election, ballotHash } = electionDefinition;
  const ballotStyle = election.ballotStyles[0]!;
  const precinct = election.precincts[0]!;
  const contests = getContests({ election, ballotStyle });
  const pageContests = contests.slice(0, 5); // first 5 contests
  const votes = vote(pageContests, {});

  const page: SummaryBallotPage = {
    ballotHash,
    ballotStyleId: ballotStyle.id,
    precinctId: precinct.id,
    isTestMode: false,
    ballotType: BallotType.Precinct,
    pageNumber: 1,
    totalPages: 2,
    ballotAuditId: 'test-audit-id-123',
    contests: pageContests,
    votes,
  };

  const encoded = encodeSummaryBallotPage(election, page);
  const decoded = decodeSummaryBallotPage(electionDefinition, encoded);

  expect(decoded.metadata.ballotHash).toEqual(
    ballotHash.slice(0, BALLOT_HASH_ENCODING_LENGTH)
  );
  expect(decoded.metadata.ballotStyleId).toEqual(ballotStyle.id);
  expect(decoded.metadata.precinctId).toEqual(precinct.id);
  expect(decoded.metadata.isTestMode).toEqual(false);
  expect(decoded.metadata.ballotType).toEqual(BallotType.Precinct);
  expect(decoded.metadata.pageNumber).toEqual(1);
  expect(decoded.metadata.totalPages).toEqual(2);
  expect(decoded.metadata.ballotAuditId).toEqual('test-audit-id-123');
  expect(decoded.metadata.contestIds).toEqual(pageContests.map((c) => c.id));
  expect(decoded.votes).toEqual(votes);
});

test('encodes & decodes multi-page summary ballot with votes', () => {
  const electionDefinition = readElectionDefinition();
  const { election, ballotHash } = electionDefinition;
  const ballotStyle = election.ballotStyles[0]!;
  const precinct = election.precincts[0]!;
  const contests = getContests({ election, ballotStyle });
  const pageContests = contests.slice(0, 5);
  const votes = vote(pageContests, {
    president: 'barchi-hallaren',
    senator: 'weiford',
  });

  const page: SummaryBallotPage = {
    ballotHash,
    ballotStyleId: ballotStyle.id,
    precinctId: precinct.id,
    isTestMode: true,
    ballotType: BallotType.Absentee,
    pageNumber: 2,
    totalPages: 3,
    ballotAuditId: 'ballot-audit-xyz',
    contests: pageContests,
    votes,
  };

  const encoded = encodeSummaryBallotPage(election, page);
  const decoded = decodeSummaryBallotPage(electionDefinition, encoded);

  expect(decoded.metadata.isTestMode).toEqual(true);
  expect(decoded.metadata.ballotType).toEqual(BallotType.Absentee);
  expect(decoded.metadata.pageNumber).toEqual(2);
  expect(decoded.metadata.totalPages).toEqual(3);
  expect(decoded.metadata.ballotAuditId).toEqual('ballot-audit-xyz');
  expect(decoded.votes).toEqual(votes);
});

test('encodes votes in canonical order even when caller passes them out of order', () => {
  const electionDefinition = readElectionDefinition();
  const { election, ballotHash } = electionDefinition;
  const ballotStyle = election.ballotStyles.find((bs) => bs.id === '12')!;
  const precinct = election.precincts[0]!;
  const canonicalContests = getContests({ election, ballotStyle });

  // Give each contest a distinct selection so that an incorrectly ordered
  // decode can't coincidentally round-trip to the same bits
  const votes: VotesDict = {};
  for (const [i, contest] of canonicalContests.entries()) {
    if (contest.type === 'candidate') {
      votes[contest.id] =
        contest.allowWriteIns && i % 3 === 0
          ? [{ id: 'write-in-WRITE IN', name: 'WRITE IN', isWriteIn: true }]
          : [contest.candidates[i % contest.candidates.length]!];
    }
  }

  const scrambledContests = [...canonicalContests].reverse();
  expect(scrambledContests.map((c) => c.id)).not.toEqual(
    canonicalContests.map((c) => c.id)
  );
  const page: SummaryBallotPage = {
    ballotHash,
    ballotStyleId: ballotStyle.id,
    precinctId: precinct.id,
    isTestMode: true,
    ballotType: BallotType.Precinct,
    pageNumber: 1,
    totalPages: 1,
    ballotAuditId: 'test-audit-id',
    contests: scrambledContests,
    votes,
  };
  const encoded = encodeSummaryBallotPage(election, page);
  const decoded = decodeSummaryBallotPage(electionDefinition, encoded);

  expect(decoded.metadata.contestIds).toEqual(
    canonicalContests.map((c) => c.id)
  );
  for (const [contestId, expectedVote] of Object.entries(votes)) {
    expect(decoded.votes[contestId]).toEqual(expectedVote);
  }
});

test('encodes & decodes multi-page summary ballot with write-in votes', () => {
  const electionDefinition = readElectionDefinition();
  const { election, ballotHash } = electionDefinition;
  const ballotStyle = election.ballotStyles[0]!;
  const precinct = election.precincts[0]!;
  const contests = getContests({ election, ballotStyle });
  // county-commissioners has 4 seats and allows write-ins. Vote a mix of a
  // named candidate and a write-in so both the named and write-in branches of
  // the per-choice encoding are exercised, with room left for the write-in.
  const pageContests = contests.filter((c) => c.id === 'county-commissioners');
  const namedCandidate = (pageContests[0] as CandidateContest).candidates[0]!;
  const writeIn: Candidate = {
    id: 'write-in-DONALD DUCK',
    name: 'DONALD DUCK',
    isWriteIn: true,
  };
  const votes: VotesDict = {
    'county-commissioners': [namedCandidate, writeIn],
  };

  const page: SummaryBallotPage = {
    ballotHash,
    ballotStyleId: ballotStyle.id,
    precinctId: precinct.id,
    isTestMode: false,
    ballotType: BallotType.Precinct,
    pageNumber: 1,
    totalPages: 1,
    ballotAuditId: 'single-page-audit-id',
    contests: pageContests,
    votes,
  };

  const encoded = encodeSummaryBallotPage(election, page);
  const decoded = decodeSummaryBallotPage(electionDefinition, encoded);

  expect(decoded.metadata.pageNumber).toEqual(1);
  expect(decoded.metadata.totalPages).toEqual(1);
  expect(decoded.votes['county-commissioners']).toEqual([
    namedCandidate,
    writeIn,
  ]);
});

test('cannot decode a summary ballot with more write-ins than seats', () => {
  const electionDefinition = readElectionDefinition();
  const { election, ballotHash } = electionDefinition;
  const ballotStyle = election.ballotStyles[0]!;
  const contestId = 'county-commissioners';
  function electionWithSeats(seats: number): Election {
    return {
      ...election,
      contests: election.contests.map((contest) =>
        contest.id === contestId
          ? { ...(contest as CandidateContest), seats }
          : contest
      ),
    };
  }

  const encodingElection = electionWithSeats(3);
  const encoded = encodeSummaryBallotPage(encodingElection, {
    ballotHash,
    ballotStyleId: ballotStyle.id,
    precinctId: election.precincts[0]!.id,
    isTestMode: false,
    ballotType: BallotType.Precinct,
    pageNumber: 1,
    totalPages: 1,
    ballotAuditId: 'too-many-write-ins-audit-id',
    contests: encodingElection.contests.filter((c) => c.id === contestId),
    votes: {
      [contestId]: ['A', 'B', 'C'].map((name) => ({
        id: `write-in-${name}`,
        name,
        isWriteIn: true,
      })),
    },
  });

  expect(() =>
    decodeSummaryBallotPage(
      { ...electionDefinition, election: electionWithSeats(2) },
      encoded
    )
  ).toThrowError('overflow: 3 must not be greater than 2');
});

test('encodes & decodes write-in contest with no room for write-ins', () => {
  const electionDefinition = readElectionDefinition();
  const { election, ballotHash } = electionDefinition;
  const ballotStyle = election.ballotStyles[0]!;
  const precinct = election.precincts[0]!;
  const contests = getContests({ election, ballotStyle });
  // county-registrar-of-wills allows write-ins but has a single seat. Filling
  // that seat with a named candidate leaves no room for write-ins, exercising
  // the maximumWriteIns === 0 branch on both encode and decode.
  const pageContests = contests.filter(
    (c) => c.id === 'county-registrar-of-wills'
  );
  const votes = vote(pageContests, {
    'county-registrar-of-wills': ['ramachandrani'],
  });

  const page: SummaryBallotPage = {
    ballotHash,
    ballotStyleId: ballotStyle.id,
    precinctId: precinct.id,
    isTestMode: false,
    ballotType: BallotType.Precinct,
    pageNumber: 1,
    totalPages: 1,
    ballotAuditId: 'no-write-in-room-audit-id',
    contests: pageContests,
    votes,
  };

  const encoded = encodeSummaryBallotPage(election, page);
  const decoded = decodeSummaryBallotPage(electionDefinition, encoded);

  expect(decoded.votes).toEqual(votes);
});

test('encodes & decodes multi-page summary ballot with yes/no votes', () => {
  const electionDefinition = readElectionDefinition();
  const { election, ballotHash } = electionDefinition;
  const ballotStyle = election.ballotStyles[0]!;
  const precinct = election.precincts[0]!;
  const contests = getContests({ election, ballotStyle });
  const yesNoContestIds = [
    'judicial-robert-demergue',
    'judicial-elmer-hull',
    'question-a',
  ];
  const pageContests = contests.filter((c) => yesNoContestIds.includes(c.id));
  // Mix yes and no answers so both decode branches are exercised.
  const votes = vote(pageContests, {
    'judicial-robert-demergue': ['judicial-robert-demergue-option-yes'],
    'judicial-elmer-hull': ['judicial-elmer-hull-option-no'],
    'question-a': ['question-a-option-yes'],
  });

  const page: SummaryBallotPage = {
    ballotHash,
    ballotStyleId: ballotStyle.id,
    precinctId: precinct.id,
    isTestMode: false,
    ballotType: BallotType.Precinct,
    pageNumber: 1,
    totalPages: 1,
    ballotAuditId: 'yesno-audit-id',
    contests: pageContests,
    votes,
  };

  const encoded = encodeSummaryBallotPage(election, page);
  const decoded = decodeSummaryBallotPage(electionDefinition, encoded);

  expect(decoded.votes).toEqual(votes);
});

test('encodes & decodes summary ballot with a straight party contest vote', () => {
  const electionDefinition = readElectionStraightPartyDefinition();
  const { election, ballotHash } = electionDefinition;
  const ballotStyle = election.ballotStyles[0]!;
  const precinct = election.precincts[0]!;
  const contests = getContests({ election, ballotStyle });
  const pageContests = contests.filter((c) => c.id === 'straight-party-ticket');
  const votes = vote(pageContests, {
    'straight-party-ticket': ['0'],
  });

  const page: SummaryBallotPage = {
    ballotHash,
    ballotStyleId: ballotStyle.id,
    precinctId: precinct.id,
    isTestMode: false,
    ballotType: BallotType.Precinct,
    pageNumber: 1,
    totalPages: 1,
    ballotAuditId: 'straight-party-audit-id',
    contests: pageContests,
    votes,
  };

  const encoded = encodeSummaryBallotPage(election, page);
  const decoded = decodeSummaryBallotPage(electionDefinition, encoded);

  expect(decoded.votes).toEqual(votes);
});

test('throws on trying to encode a bad yes/no vote', () => {
  const electionDefinition = readElectionDefinition();
  const { election, ballotHash } = electionDefinition;
  const ballotStyle = election.ballotStyles[0]!;
  const precinct = election.precincts[0]!;
  const contests = getContests({ election, ballotStyle });
  const pageContests = contests.filter(
    (c) => c.id === 'judicial-robert-demergue'
  );

  const page: SummaryBallotPage = {
    ballotHash,
    ballotStyleId: ballotStyle.id,
    precinctId: precinct.id,
    isTestMode: false,
    ballotType: BallotType.Precinct,
    pageNumber: 1,
    totalPages: 1,
    ballotAuditId: 'bad-yesno-audit-id',
    contests: pageContests,
    votes: {
      'judicial-robert-demergue':
        'judicial-robert-demergue-option-yes' as unknown as string[],
    },
  };

  expect(() => encodeSummaryBallotPage(election, page)).toThrowError(
    'cannot encode a non-array yes/no vote: "judicial-robert-demergue-option-yes"'
  );

  // Overvotes are encodable (both bits set); the scanner detects the overvote
  // after decoding, not the encoder.
  page.votes['judicial-robert-demergue'] = [
    'judicial-robert-demergue-option-yes',
    'judicial-robert-demergue-option-no',
  ];
  expect(() => encodeSummaryBallotPage(election, page)).not.toThrow();
  const decoded = decodeSummaryBallotPage(
    electionDefinition,
    encodeSummaryBallotPage(election, page)
  );
  expect(decoded.votes['judicial-robert-demergue']).toEqual([
    'judicial-robert-demergue-option-yes',
    'judicial-robert-demergue-option-no',
  ]);
});

function buildEmptyVotesBmdPage(): {
  electionDefinition: ReturnType<typeof readElectionDefinition>;
  page: SummaryBallotPage;
} {
  const electionDefinition = readElectionDefinition();
  const { election, ballotHash } = electionDefinition;
  const ballotStyle = election.ballotStyles[0]!;
  const precinct = election.precincts[0]!;
  const pageContests = getContests({ election, ballotStyle }).slice(0, 5);

  return {
    electionDefinition,
    page: {
      ballotHash,
      ballotStyleId: ballotStyle.id,
      precinctId: precinct.id,
      isTestMode: false,
      ballotType: BallotType.Precinct,
      pageNumber: 1,
      totalPages: 1,
      ballotAuditId: 'padding-audit-id',
      contests: pageContests,
      votes: vote(pageContests, {}),
    },
  };
}

test('cannot decode a summary ballot that includes extra data at the end', () => {
  const { electionDefinition, page } = buildEmptyVotesBmdPage();
  const { election } = electionDefinition;

  const corrupted = encodeSummaryBallotPageInto(election, page, new BitWriter())
    .writeBoolean(true)
    .toUint8Array();

  expect(() =>
    decodeSummaryBallotPage(electionDefinition, corrupted)
  ).toThrowError('unexpected data found while reading padding, expected EOF');
});

test('cannot decode a summary ballot that includes too much padding at the end', () => {
  const { electionDefinition, page } = buildEmptyVotesBmdPage();
  const { election } = electionDefinition;

  const corrupted = encodeSummaryBallotPageInto(election, page, new BitWriter())
    .writeUint8(0)
    .toUint8Array();

  expect(() =>
    decodeSummaryBallotPage(electionDefinition, corrupted)
  ).toThrowError('unexpected data found while reading padding, expected EOF');
});

test('decode ballot hash from summary ballot metadata', () => {
  const electionDefinition = readElectionDefinition();
  const { election, ballotHash } = electionDefinition;
  const ballotStyle = election.ballotStyles[0]!;
  const precinct = election.precincts[0]!;
  const contests = getContests({ election, ballotStyle });

  const page: SummaryBallotPage = {
    ballotHash,
    ballotStyleId: ballotStyle.id,
    precinctId: precinct.id,
    isTestMode: false,
    ballotType: BallotType.Precinct,
    pageNumber: 1,
    totalPages: 2,
    ballotAuditId: 'audit-id',
    contests: contests.slice(0, 3),
    votes: vote(contests.slice(0, 3), {}),
  };

  const encoded = encodeSummaryBallotPage(election, page);
  expect(decodeBallotHash(encoded)).toEqual(
    ballotHash.slice(0, BALLOT_HASH_ENCODING_LENGTH)
  );
});

test('encodes & decodes 3-option yesno contest — all three options round-trip', () => {
  const electionDefinition = readElectionTwoPartyPrimaryDefinition();
  const { election, ballotHash } = electionDefinition;
  // The fishing contest has three options: ban-fishing (YES), allow-fishing
  // (NO), and regulate-fishing (REGULATE). Pick a ballot style that includes it.
  const ballotStyle = election.ballotStyles[0]!;
  const precinct = election.precincts[0]!;
  const contests = getContests({ election, ballotStyle });
  const pageContests = contests.filter((c) => c.id === 'fishing');

  function roundTrip(fishingVote: string[]): string[] {
    const votes = vote(pageContests, { fishing: fishingVote });
    const page: SummaryBallotPage = {
      ballotHash,
      ballotStyleId: ballotStyle.id,
      precinctId: precinct.id,
      isTestMode: false,
      ballotType: BallotType.Precinct,
      pageNumber: 1,
      totalPages: 1,
      ballotAuditId: 'fishing-audit-id',
      contests: pageContests,
      votes,
    };
    const encoded = encodeSummaryBallotPage(election, page);
    const decoded = decodeSummaryBallotPage(electionDefinition, encoded);
    return decoded.votes['fishing'] as string[];
  }

  expect(roundTrip(['ban-fishing'])).toEqual(['ban-fishing']);
  expect(roundTrip(['allow-fishing'])).toEqual(['allow-fishing']);
  expect(roundTrip(['regulate-fishing'])).toEqual(['regulate-fishing']);
});

test('3-option yesno overvote encodes and decodes correctly', () => {
  // Overvotes are encodable (N bits set); the scanner detects the overvote
  // after decoding, not the encoder.
  const electionDefinition = readElectionTwoPartyPrimaryDefinition();
  const { election, ballotHash } = electionDefinition;
  const ballotStyle = election.ballotStyles[0]!;
  const precinct = election.precincts[0]!;
  const contests = getContests({ election, ballotStyle });
  const pageContests = contests.filter((c) => c.id === 'fishing');

  const page: SummaryBallotPage = {
    ballotHash,
    ballotStyleId: ballotStyle.id,
    precinctId: precinct.id,
    isTestMode: false,
    ballotType: BallotType.Precinct,
    pageNumber: 1,
    totalPages: 1,
    ballotAuditId: 'fishing-overvote-audit-id',
    contests: pageContests,
    votes: { fishing: ['ban-fishing', 'regulate-fishing'] },
  };

  expect(() => encodeSummaryBallotPage(election, page)).not.toThrow();
  const decoded = decodeSummaryBallotPage(
    electionDefinition,
    encodeSummaryBallotPage(election, page)
  );
  expect(decoded.votes['fishing']).toEqual(['ban-fishing', 'regulate-fishing']);
});
