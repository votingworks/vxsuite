import { describe, expect, test } from 'vitest';
import * as fc from 'fast-check';
import { assertDefined, DateWithoutTime, find, ok } from '@votingworks/basics';
import {
  ballotPaperDimensions,
  getBallotStyle,
  getCandidateParties,
  getContestDistrictName,
  getContests,
  findContest,
  getContestsFromIds,
  formatBallotHash,
  getPartyAbbreviationByPartyId,
  getPartyForBallotStyle,
  getPartyForBallotStyleId,
  isCombinedBallotPrimary,
  getPartyIdsWithContests,
  getPrecinctById,
  isVotePresent,
  vote,
  formatElectionPackageHash,
  formatElectionHashes,
  getGroupIdFromBallotStyleId,
  getAllPrecinctsAndSplits,
  findPrecinctOrSplit,
  getOrderedCandidates,
  getSortedCandidateVote,
  getPrimaryElectionType,
} from './election_utils.ts';
import {
  election,
  electionTwoPartyPrimary,
  primaryElection,
} from '../test/election.ts';
import {
  BallotIdSchema,
  HmpbBallotPaperSize,
  BallotStyleSchema,
  type CandidateContest,
  CandidateSchema,
  type CandidateVote,
  PartyIdSchema,
  WriteInIdSchema,
  type YesNoContest,
  BmdBallotPaperSize,
  hasSplits,
  type DistrictId,
  type Precinct,
  type PrecinctWithSplits,
  type PrecinctWithoutSplits,
  type CandidateOrderings,
  type Election,
  type PollingPlace,
  PollingPlacesSchema,
  type Party,
  type BallotStyle,
  type PrimaryElectionType,
  type PrecinctOrSplitId,
} from './election.ts';
import { safeParse, safeParseJson, unsafeParse } from './generic.ts';
import {
  testCdfBallotDefinition,
  testVxfElection,
} from './cdf/ballot-definition/fixtures.ts';
import {
  decodeElectionData,
  hashElectionData,
  parseValidatedElection,
  safeParseElection,
} from './election_parsing.ts';
import { normalizeVxfAfterCdfConversion } from '../test/cdf_conversion_helpers.ts';

test('can build votes from a candidate ID', () => {
  const contests = election.contests.filter((c) => c.id === 'CC');
  const contest = contests[0] as CandidateContest;

  expect(vote(contests, { CC: 'C' })).toEqual({
    CC: [contest.candidates[0]],
  });
});

test('can build votes from an array of candidate IDs', () => {
  const contests = election.contests.filter((c) => c.id === 'CC');
  const contest = contests[0] as CandidateContest;

  expect(
    vote(contests, { [contest.id]: contest.candidates.map((c) => c.id) })
  ).toEqual({
    [contest.id]: contest.candidates,
  });
});

test('can build votes from yesno values', () => {
  const yesNoContest = find(election.contests, (c) => c.id === 'YNC');
  expect(vote([yesNoContest], { YNC: ['option-yes'] })).toEqual({
    YNC: ['option-yes'],
  });
  expect(vote([yesNoContest], { YNC: ['option-no'] })).toEqual({
    YNC: ['option-no'],
  });
});

test('can build votes from a candidate object', () => {
  const contests = election.contests.filter((c) => c.id === 'CC');
  const contest = contests[0] as CandidateContest;
  const candidate = contest.candidates[0]!;

  expect(vote(contests, { CC: candidate })).toEqual({
    CC: [candidate],
  });
});

test('can build votes from a candidates array', () => {
  const contests = election.contests.filter((c) => c.id === 'CC');
  const contest = contests[0] as CandidateContest;
  const { candidates } = contest;

  expect(vote(contests, { CC: candidates })).toEqual({
    CC: candidates,
  });
});

test('vote throws when given a contest id that does not match a contest', () => {
  expect(() => vote([], { nope: 'yes-option' })).toThrowError(
    'unknown contest specified in vote shorthand'
  );
});

test('vote fills in empty votes', () => {
  const contests = election.contests.filter((c) => c.id === 'CC');

  expect(vote(contests, {})).toEqual({
    CC: [],
  });
});

test('getPartyForBallotStyleId', () => {
  const ballotStyle = primaryElection.ballotStyles[0]!;
  expect(
    getPartyForBallotStyleId({
      ballotStyleId: ballotStyle.id,
      election: primaryElection,
    })?.id
  ).toEqual(ballotStyle.partyId);
  expect(
    getPartyForBallotStyleId({
      ballotStyleId: 'nope',
      election: primaryElection,
    })
  ).toBeUndefined();
});

test('getPartyForBallotStyle', () => {
  const party = primaryElection.parties[1]!;
  expect(
    getPartyForBallotStyle(primaryElection, { partyId: party.id })
  ).toEqual(party);

  expect(
    getPartyForBallotStyle(primaryElection, { partyId: undefined })
  ).toBeUndefined();
});

test('findContest', () => {
  const { contests } = electionTwoPartyPrimary;
  expect(findContest({ contests, contestId: contests[0]!.id })).toEqual(
    contests[0]
  );
  expect(findContest({ contests, contestId: 'nope' })).toBeUndefined();
});

test('can get a party abbreviation by party ID', () => {
  expect(
    getPartyAbbreviationByPartyId({
      partyId: primaryElection.parties[0]!.id,
      election: { ...primaryElection },
    })
  ).toEqual('D');

  expect(
    getPartyAbbreviationByPartyId({
      partyId: primaryElection.parties[0]!.id,
      election: { ...primaryElection, parties: [] },
    })
  ).toEqual('');
});

test('getPrecinctById', () => {
  expect(
    getPrecinctById({ election, precinctId: election.precincts[0]!.id })
  ).toEqual(election.precincts[0]);
  expect(getPrecinctById({ election, precinctId: '' })).toBeUndefined();
});

describe('getPrimaryElectionType', () => {
  test('null for general election', () => {
    expect(
      getPrimaryElectionType({
        ballotStyles: [],
        type: 'general',
      })
    ).toBeNull();
  });

  const nonPartisanBallotStyle: BallotStyle = {
    ...assertDefined(election.ballotStyles[0]),
    partyId: undefined,
  };

  const partisanBallotStyle: BallotStyle = {
    ...assertDefined(election.ballotStyles[0]),
    partyId: 'party1',
  };

  test('derives from ballot styles for older primary elections (no primaryType field)', () => {
    expect(
      getPrimaryElectionType({
        type: 'primary',
        ballotStyles: [partisanBallotStyle],
      })
    ).toEqual<PrimaryElectionType>('closed');

    expect(
      getPrimaryElectionType({
        type: 'primary',
        ballotStyles: [nonPartisanBallotStyle],
      })
    ).toEqual<PrimaryElectionType>('combined');
  });

  test('returns primaryType field for primary elections, when available', () => {
    for (const [primaryType, ballotStyles] of [
      ['closed', [nonPartisanBallotStyle]],
      ['closed', [partisanBallotStyle]],
      ['combined', [nonPartisanBallotStyle]],

      // Not a valid election; included for completeness:
      ['combined', [partisanBallotStyle]],
    ] as const satisfies Array<[PrimaryElectionType, BallotStyle[]]>) {
      expect(
        getPrimaryElectionType({ type: 'primary', ballotStyles, primaryType })
      ).toEqual(primaryType);
    }
  });

  test('ignores primaryType field for general elections', () => {
    for (const primaryType of [
      'closed',
      'combined',
    ] as const satisfies PrimaryElectionType[]) {
      const ballotStyles = [partisanBallotStyle];
      expect(
        getPrimaryElectionType({ type: 'general', ballotStyles, primaryType })
      ).toBeNull();
    }
  });
});

test('isCombinedBallotPrimary', () => {
  // general election
  expect(isCombinedBallotPrimary(election)).toEqual(false);

  // closed primary (ballot styles have partyId)
  expect(isCombinedBallotPrimary(primaryElection)).toEqual(false);

  // combined ballot primary (ballot styles have no partyId)
  const combinedBallotPrimaryElection: Election = {
    ...primaryElection,
    ballotStyles: primaryElection.ballotStyles.map((bs) => ({
      ...bs,
      partyId: undefined,
    })),
  };
  expect(isCombinedBallotPrimary(combinedBallotPrimaryElection)).toEqual(true);
});

test('getGroupIdFromBallotStyleId', () => {
  expect(
    getGroupIdFromBallotStyleId({
      ballotStyleId: '1',
      election,
    })
  ).toEqual('1');
});

test('getContests, version <= 4.1 elections with no `primaryType`', () => {
  // general election ballot
  expect(
    getContests({
      ballotStyle: getBallotStyle({
        ballotStyleId: '1',
        election,
      })!,
      election,
    }).map((c) => c.id)
  ).toEqual(['CC', 'YNC']);

  // primary ballots without non-partisan races
  expect(
    getContests({
      ballotStyle: getBallotStyle({
        ballotStyleId: '1M',
        election: electionTwoPartyPrimary,
      })!,
      election: electionTwoPartyPrimary,
    }).map((c) => c.id)
  ).toEqual(['best-animal-mammal', 'zoo-council-mammal', 'fishing']);

  expect(
    getContests({
      ballotStyle: getBallotStyle({
        ballotStyleId: '2F',
        election: electionTwoPartyPrimary,
      })!,
      election: electionTwoPartyPrimary,
    }).map((c) => c.id)
  ).toEqual(['best-animal-fish', 'aquarium-council-fish', 'fishing']);

  // combined ballot primary (ballot styles have no partyId) — returns all contests
  const combinedBallotPrimaryElection: Election = {
    ...electionTwoPartyPrimary,
    ballotStyles: electionTwoPartyPrimary.ballotStyles.map((bs) => ({
      ...bs,
      partyId: undefined,
    })),
  };
  expect(
    getContests({
      ballotStyle: getBallotStyle({
        ballotStyleId: '1M',
        election: combinedBallotPrimaryElection,
      })!,
      election: combinedBallotPrimaryElection,
    }).map((c) => c.id)
  ).toEqual([
    'best-animal-mammal',
    'best-animal-fish',
    'zoo-council-mammal',
    'aquarium-council-fish',
    'fishing',
  ]);
});

describe('getContests', () => {
  function mockOffice(partial: Partial<CandidateContest>) {
    return { ...partial, type: 'candidate' } as unknown as CandidateContest;
  }

  function mockMeasure(partial: Partial<YesNoContest>) {
    return { ...partial, type: 'yesno' } as unknown as YesNoContest;
  }

  test('general election: returns all contests with matching districts', () => {
    const contests = getContests({
      ballotStyle: { districts: ['d1', 'd3'] },
      election: {
        ballotStyles: [],
        contests: [
          mockOffice({ id: 'c1', districtId: 'd1', partyId: 'p1' }),
          mockOffice({ id: 'c2', districtId: 'd2', partyId: 'p1' }),
          mockOffice({ id: 'c3', districtId: 'd3' }),
          mockOffice({ id: 'c4', districtId: 'd1', partyId: 'p2' }),
          mockMeasure({ id: 'm1', districtId: 'd1' }),
          mockMeasure({ id: 'm2', districtId: 'd2' }),
        ],
        type: 'general',
      },
    });

    expect(contests.map((c) => c.id)).toEqual(['c1', 'c3', 'c4', 'm1']);
  });

  test('primaryType = combined: returns all contests with matching districts', () => {
    const contests = getContests({
      ballotStyle: { districts: ['d1', 'd3'] },
      election: {
        ballotStyles: [],
        contests: [
          mockOffice({ id: 'c1', districtId: 'd1', partyId: 'p1' }),
          mockOffice({ id: 'c2', districtId: 'd2', partyId: 'p1' }),
          mockOffice({ id: 'c3', districtId: 'd3' }),
          mockOffice({ id: 'c4', districtId: 'd1', partyId: 'p2' }),
          mockMeasure({ id: 'm1', districtId: 'd1' }),
          mockMeasure({ id: 'm2', districtId: 'd2' }),
        ],
        primaryType: 'combined',
        type: 'primary',
      },
    });

    expect(contests.map((c) => c.id)).toEqual(['c1', 'c3', 'c4', 'm1']);
  });

  test('primaryType = closed: matches partisan/nonpartisan contests based on ballot style party', () => {
    const nonpartisanBallotStyle = { districts: ['d1', 'd3'] } as const;
    const p1BallotStyle = { districts: ['d1', 'd3'], partyId: 'p1' } as const;
    const p2BallotStyle = { districts: ['d1', 'd3'], partyId: 'p2' } as const;

    const closed = {
      ballotStyles: [], // Unused when primaryType is set.
      contests: [
        mockOffice({ id: 'c1', districtId: 'd1', partyId: 'p1' }),
        mockOffice({ id: 'c2', districtId: 'd2', partyId: 'p1' }),
        mockOffice({ id: 'c3', districtId: 'd3' }),
        mockOffice({ id: 'c4', districtId: 'd1', partyId: 'p2' }),
        mockMeasure({ id: 'm1', districtId: 'd1' }),
        mockMeasure({ id: 'm2', districtId: 'd2' }),
      ],
      primaryType: 'closed',
      type: 'primary',
    } as const;

    function contestIds(
      ballotStyle: Pick<BallotStyle, 'districts' | 'partyId'>
    ) {
      return getContests({ ballotStyle, election: closed }).map((c) => c.id);
    }

    expect(contestIds(nonpartisanBallotStyle)).toEqual(['c3', 'm1']);
    expect(contestIds(p1BallotStyle)).toEqual(['c1', 'c3', 'm1']);
    expect(contestIds(p2BallotStyle)).toEqual(['c3', 'c4', 'm1']);
  });
});

test('getContestsFromIds', () => {
  expect(getContestsFromIds(electionTwoPartyPrimary, [])).toEqual([]);
  expect(
    getContestsFromIds(electionTwoPartyPrimary, ['best-animal-mammal'])
  ).toEqual([electionTwoPartyPrimary.contests[0]]);
  expect(
    getContestsFromIds(electionTwoPartyPrimary, [
      'best-animal-mammal',
      'best-animal-mammal',
    ])
  ).toEqual([electionTwoPartyPrimary.contests[0]]);
  expect(() =>
    getContestsFromIds(electionTwoPartyPrimary, ['not-a-contest-id'])
  ).toThrowError('Contest not-a-contest-id not found');
});

test('getPartyIdsWithContests', () => {
  expect(getPartyIdsWithContests(election)).toMatchObject([undefined]);
  expect(getPartyIdsWithContests(electionTwoPartyPrimary)).toMatchObject([
    '0',
    '1',
    undefined,
  ]);
});

test('getContestDistrictName', () => {
  expect(
    getContestDistrictName(
      electionTwoPartyPrimary,
      electionTwoPartyPrimary.contests[0]!
    )
  ).toEqual('District 1');
});

test('isVotePresent', () => {
  expect(isVotePresent()).toEqual(false);
  expect(isVotePresent([])).toEqual(false);
  expect(isVotePresent(['option-yes'])).toEqual(true);
  expect(
    isVotePresent([
      election.contests.find(
        (c): c is CandidateContest => c.type === 'candidate'
      )!.candidates[0]!,
    ])
  ).toEqual(true);
});

test('candidate schema', () => {
  // invalid IDs
  safeParse(CandidateSchema, { id: '', name: 'Empty' }).unsafeUnwrapErr();
  safeParse(CandidateSchema, {
    id: '_abc',
    name: 'Starts with underscore',
  }).unsafeUnwrapErr();
  safeParse(CandidateSchema, {
    id: 'write-in',
    name: 'Not a write-in',
    isWriteIn: false,
  }).unsafeUnwrapErr();
  safeParse(CandidateSchema, {
    id: 'some-id',
    name: 'Invalid write-in value',
    isWriteIn: true,
  }).unsafeUnwrapErr();
  // valid IDs
  safeParse(CandidateSchema, {
    id: 'bob-loblaw',
    name: 'Bob Loblaw',
  }).unsafeUnwrap();
  safeParse(CandidateSchema, {
    id: 'write-in',
    name: 'Write-in',
    isWriteIn: true,
  }).unsafeUnwrap();

  expect(
    safeParse(CandidateSchema, {
      id: 'bob-loblaw',
      name: 'Bob Loblaw',
      firstName: 'Bob',
      middleName: 'Lob',
      lastName: 'Loblaw',
    })
  ).toEqual(
    ok({
      id: 'bob-loblaw',
      name: 'Bob Loblaw',
      firstName: 'Bob',
      middleName: 'Lob',
      lastName: 'Loblaw',
    })
  );

  expect(
    safeParse(CandidateSchema, {
      id: 'bob-loblaw',
      name: 'Bob Loblaw',
      firstName: '',
      middleName: '',
      lastName: '',
    })
  ).toEqual(
    ok({
      id: 'bob-loblaw',
      name: 'Bob Loblaw',
    })
  );

  // Designations are trimmed, preserving internal whitespace
  expect(
    safeParse(CandidateSchema, {
      id: 'bob-loblaw',
      name: 'Bob Loblaw',
      designation: '  Member of City Council  ',
    })
  ).toEqual(
    ok({
      id: 'bob-loblaw',
      name: 'Bob Loblaw',
      designation: 'Member of City Council',
    })
  );

  expect(
    safeParse(CandidateSchema, {
      id: 'bob-loblaw',
      name: 'Bob Loblaw',
      designation: '   ',
    })
  ).toEqual(
    ok({
      id: 'bob-loblaw',
      name: 'Bob Loblaw',
    })
  );
});

test('write-in ID schema', () => {
  // invalid IDs
  safeParse(WriteInIdSchema, '').unsafeUnwrapErr();
  safeParse(WriteInIdSchema, 'abc').unsafeUnwrapErr();
  safeParse(WriteInIdSchema, '__write-in').unsafeUnwrapErr();
  safeParse(WriteInIdSchema, 'writein').unsafeUnwrapErr();

  // valid IDs
  safeParse(WriteInIdSchema, 'write-in').unsafeUnwrap();
  safeParse(WriteInIdSchema, 'write-in-BOB').unsafeUnwrap();
  safeParse(WriteInIdSchema, 'write-in-1-BOB').unsafeUnwrap();
});

test('ballot ID schema', () => {
  // invalid IDs
  safeParse(BallotIdSchema, '').unsafeUnwrapErr();
  safeParse(BallotIdSchema, '_').unsafeUnwrapErr();

  // valid IDs
  safeParse(BallotIdSchema, 'abc').unsafeUnwrap();
  safeParse(BallotIdSchema, 'abc-123').unsafeUnwrap();
});

test('election schema', () => {
  safeParseElection(electionTwoPartyPrimary).unsafeUnwrap();

  fc.assert(
    fc.property(fc.anything(), (value) => {
      safeParseElection(value).unsafeUnwrapErr();
    })
  );

  const candidateContest = election.contests.find(
    (c): c is CandidateContest => c.type === 'candidate'
  )!;
  const yesnoContest = election.contests.find(
    (c): c is YesNoContest => c.type === 'yesno'
  )!;
  const parsedElection = safeParseElection({
    ...election,
    contests: [
      {
        ...candidateContest,
        candidates: [
          ...candidateContest.candidates.map((c) => ({
            ...c,
            partyIds: [election.parties[0]!.id],
          })),
          ...candidateContest.candidates.map((c) => ({
            ...c,
            id: `${c.id}-noparty`,
            partyIds: [],
          })),
        ],
      },
      yesnoContest,
    ],
  }).unsafeUnwrap();

  for (const contest of parsedElection.contests) {
    if (contest.type === 'candidate') {
      for (const candidate of contest.candidates) {
        expect(candidate.partyIds).toEqual(
          candidate.id.endsWith('-noparty') ? [] : [election.parties[0]!.id]
        );
      }
    }
  }
});

test('primary with inferred type fails validation with mixed partyId ballot styles', () => {
  const mixedPrimary: Election = {
    ...primaryElection,
    ballotStyles: [
      primaryElection.ballotStyles[0]!,
      { ...primaryElection.ballotStyles[1]!, partyId: undefined },
    ],
    primaryType: undefined,
  };
  const result = safeParseElection(mixedPrimary);
  expect(result.err()?.message).toContain(
    'must either all have a partyId (closed primary) or all omit partyId (combined ballot primary)'
  );
});

test('fails validation on general election with `primaryType` set', () => {
  expect(
    safeParseElection({ ...election, primaryType: 'closed' }).err()?.message
  ).toContain('General elections must not have a primaryType.');
});

test('fails validation on combined primary with partisan ballot style', () => {
  const party1 = election.parties[0]!;
  const bs1 = election.ballotStyles[0]!;

  const input: Election = {
    ...election,
    ballotStyles: [
      { ...bs1, id: 'bs1', partyId: undefined },
      { ...bs1, id: 'bs2', partyId: party1.id },
    ],
    primaryType: 'combined',
    type: 'primary',
  };

  expect(safeParseElection(input).err()?.message).toContain(
    'Partisan ballot style found in combined ballot primary.'
  );
});

test('fails validation on general election with partisan ballot style', () => {
  const party1 = election.parties[0]!;
  const bs1 = election.ballotStyles[0]!;

  const input: Election = {
    ...election,
    ballotStyles: [
      { ...bs1, id: 'bs1', partyId: undefined },
      { ...bs1, id: 'bs2', partyId: party1.id },
    ],
    type: 'general',
  };

  expect(safeParseElection(input).err()?.message).toContain(
    'Partisan ballot style found in general election.'
  );
});

test('passes validation on combined primary with only nonpartisan ballot styles', () => {
  const bs1 = election.ballotStyles[0]!;

  const input: Election = {
    ...election,
    ballotStyles: [
      { ...bs1, id: 'bs1', partyId: undefined },
      { ...bs1, id: 'bs2', partyId: undefined },
    ],
    primaryType: 'combined',
    type: 'primary',
  };

  expect(safeParseElection(input)).toEqual(ok(input));
});

test('passes validation on closed primary with mixed partisan/nonpartisan ballot styles', () => {
  const party1 = election.parties[0]!;
  const bs1 = election.ballotStyles[0]!;

  const input: Election = {
    ...election,
    ballotStyles: [
      { ...bs1, id: 'bs1', partyId: undefined },
      { ...bs1, id: 'bs2', partyId: party1.id },
    ],
    primaryType: 'closed',
    type: 'primary',
  };

  expect(safeParseElection(input)).toEqual(ok(input));
});

test('getCandidateParties', () => {
  expect(
    getCandidateParties(election.parties, {
      id: 'bob-loblaw',
      name: 'Bob Loblaw',
    })
  ).toEqual([]);

  expect(
    getCandidateParties(election.parties, {
      id: 'bob-loblaw',
      name: 'Bob Loblaw',
      partyIds: election.parties.map(({ id }) => id),
    })
  ).toEqual(election.parties);

  expect(() =>
    getCandidateParties(election.parties, {
      id: 'bob-loblaw',
      name: 'Bob Loblaw',
      partyIds: [unsafeParse(PartyIdSchema, 'not-a-listed-party')],
    })
  ).toThrowError(/not-a-listed-party/);
});

test('BallotStyleSchema with ballot style languages', () => {
  const ballotStyle = {
    districts: ['district1', 'district2'],
    id: 'ballotStyle1_en_es-US',
    groupId: 'ballotStyle1',
    languages: ['en', 'es-US'],
    precincts: ['precinct1', 'precinct2'],
  } as const;

  const ballotStyleJson = JSON.stringify(ballotStyle);

  expect(
    safeParseJson(ballotStyleJson, BallotStyleSchema).unsafeUnwrap()
  ).toEqual(ballotStyle);
});

test('formatBallotHash', () => {
  expect(formatBallotHash('1234567890abcdef')).toEqual('1234567');
});

test('formatElectionPackageHash', () => {
  expect(formatElectionPackageHash('1234567890abcdef')).toEqual('1234567');
});

test('formatElectionHashes', () => {
  expect(
    formatElectionHashes('00000000000000000000', '11111111111111111111')
  ).toEqual('0000000-1111111');
});

test('parseValidatedElection round-trips a validated election', () => {
  for (const value of [
    election,
    primaryElection,
    electionTwoPartyPrimary,
    testVxfElection,
    testCdfBallotDefinition,
  ]) {
    const validated = safeParseElection(value).unsafeUnwrap();
    const parsed = parseValidatedElection(JSON.stringify(validated));
    expect(parsed).toEqual(validated);
    expect(parsed.date).toBeInstanceOf(DateWithoutTime);
  }
});

test('decodeElectionData decodes valid UTF-8 to text with the same hash', () => {
  const bytes = new TextEncoder().encode('{"title":"Élection 选举"}');
  const text = decodeElectionData(bytes).unsafeUnwrap();
  expect(text).toEqual('{"title":"Élection 选举"}');
  expect(hashElectionData(text)).toEqual(hashElectionData(bytes));
});

test('decodeElectionData rejects invalid UTF-8', () => {
  expect(
    decodeElectionData(new Uint8Array([0x7b, 0xff, 0x7d])).err()
  ).toBeInstanceOf(TypeError);
});

test('decodeElectionData keeps a byte order mark so the JSON fails to parse', () => {
  const json = JSON.stringify(election);
  safeParseElection(json).unsafeUnwrap();

  const text = decodeElectionData(
    new Uint8Array([0xef, 0xbb, 0xbf, ...new TextEncoder().encode(json)])
  ).unsafeUnwrap();
  expect(text).toEqual(`\uFEFF${json}`); // byte order mark
  expect(safeParseElection(text).err()).toBeInstanceOf(SyntaxError);
});

test('safeParseElection decodes bytes strictly', () => {
  const bytes = new TextEncoder().encode(JSON.stringify(election));
  expect(safeParseElection(bytes).unsafeUnwrap()).toEqual(
    safeParseElection(election).unsafeUnwrap()
  );
  expect(
    safeParseElection(new Uint8Array([0x7b, 0xff, 0x7d])).err()
  ).toBeInstanceOf(TypeError);
  expect(
    safeParseElection(new Uint8Array([0xef, 0xbb, 0xbf, ...bytes])).err()
  ).toBeInstanceOf(SyntaxError);
});

test('safeParseElection converts CDF to VXF', () => {
  expect(safeParseElection(testCdfBallotDefinition).unsafeUnwrap()).toEqual(
    normalizeVxfAfterCdfConversion(testVxfElection)
  );
  expect(
    safeParseElection(JSON.stringify(testCdfBallotDefinition)).unsafeUnwrap()
  ).toEqual(normalizeVxfAfterCdfConversion(testVxfElection));
});

test('safeParseElection shows VXF parsing errors by default', () => {
  // Try an election that doesn't parse as either VXF or CDF
  const error = safeParseElection({}).unsafeUnwrapErr();
  expect(error.message).toContain('Invalid election:');
  expect(error.message).toContain('- title: ');
});

test('safeParseElection shows CDF parsing errors when input seems like it might be CDF', () => {
  const error = safeParseElection({
    ...testCdfBallotDefinition,
    GeneratedDate: 1,
  }).unsafeUnwrapErr();
  expect(error.message).toContain('Invalid CDF election:');
  expect(error.message).toContain('"GeneratedDate"');
});

test('ballotPaperDimensions', () => {
  expect(ballotPaperDimensions(HmpbBallotPaperSize.Letter)).toEqual({
    width: 8.5,
    height: 11,
  });
  expect(ballotPaperDimensions(HmpbBallotPaperSize.Legal)).toEqual({
    width: 8.5,
    height: 14,
  });
  expect(ballotPaperDimensions(HmpbBallotPaperSize.Custom17)).toEqual({
    width: 8.5,
    height: 17,
  });
  expect(ballotPaperDimensions(HmpbBallotPaperSize.Custom18)).toEqual({
    width: 8.5,
    height: 18,
  });
  expect(ballotPaperDimensions(HmpbBallotPaperSize.Custom19)).toEqual({
    width: 8.5,
    height: 19,
  });
  expect(ballotPaperDimensions(HmpbBallotPaperSize.Custom20)).toEqual({
    width: 8.5,
    height: 20,
  });
  expect(ballotPaperDimensions(HmpbBallotPaperSize.Custom22)).toEqual({
    width: 8.5,
    height: 22,
  });
  expect(ballotPaperDimensions(BmdBallotPaperSize.Vsap150Thermal)).toEqual({
    width: 8,
    height: 13.25,
  });
});

test('hasSplits', () => {
  const districtIds: DistrictId[] = ['district-1'];
  const precincts = [
    {
      id: 'precinct-1',
      name: 'Precinct 1',
      splits: [
        {
          districtIds,
          id: 'split-a',
          name: 'Split A',
          clerkSignatureCaption: 'Signature',
          electionTitleOverride: 'Title',
        },
      ],
    },
    {
      id: 'precinct-2',
      name: 'Precinct 2',
      districtIds,
    },
  ];

  expect(hasSplits(precincts[0]!)).toEqual(true);
  expect(hasSplits(precincts[1]!)).toEqual(false);
});

test('getAllPrecinctsAndSplits', () => {
  expect(getAllPrecinctsAndSplits(election)).toEqual([
    { precinct: election.precincts[0] },
  ]);
  const precinct2: Precinct = {
    id: 'precinct-2',
    name: 'Precinct 2',
    splits: [
      {
        id: 'split-1',
        name: 'Split 1',
        districtIds: ['district-1'],
      },
      {
        id: 'split-2',
        name: 'Split 2',
        districtIds: ['district-2'],
      },
    ],
  };
  expect(
    getAllPrecinctsAndSplits({
      ...election,
      precincts: [...election.precincts, precinct2],
    })
  ).toEqual([
    { precinct: election.precincts[0] },
    { precinct: precinct2, split: precinct2.splits[0] },
    { precinct: precinct2, split: precinct2.splits[1] },
  ]);
});

test('getAllPrecinctsAndSplits sorts with numeric-aware locale comparison', () => {
  const precinct1: Precinct = {
    id: 'precinct-1',
    name: '1 - North',
    districtIds: ['district-1'],
  };
  const precinct10: Precinct = {
    id: 'precinct-10',
    name: '10 - Center',
    splits: [
      {
        id: 'split-10a',
        name: '10A - East',
        districtIds: ['district-1'],
      },
      {
        id: 'split-10b',
        name: '10B - West',
        districtIds: ['district-1'],
      },
    ],
  };
  const precinct2: Precinct = {
    id: 'precinct-2',
    name: '2 - South',
    districtIds: ['district-1'],
  };

  const result = getAllPrecinctsAndSplits({
    ...election,
    precincts: [precinct10, precinct1, precinct2],
  });

  // Verify numeric sort: 1, 2, 10A, 10B (not lexicographic: 1, 10A, 10B, 2)
  expect(result).toEqual([
    { precinct: precinct1 },
    { precinct: precinct2 },
    { precinct: precinct10, split: precinct10.splits[0] },
    { precinct: precinct10, split: precinct10.splits[1] },
  ]);
});

describe('findPrecinctOrSplit', () => {
  const wholePrecinct: PrecinctWithoutSplits = {
    id: 'p1',
    name: 'Precinct 1',
    districtIds: ['district-1'],
  };

  const splitPrecinct: PrecinctWithSplits = {
    id: 'p2',
    name: 'Precinct 2',
    splits: [
      { id: 's0', name: 'Split 1', districtIds: ['district-1'] },
      { id: 's1', name: 'Split 2', districtIds: ['district-2'] },
    ],
  };

  const precincts: readonly Precinct[] = [wholePrecinct, splitPrecinct];

  test('finds a precinct without splits', () => {
    expectPrecinct({ precinctId: 'p1' }, wholePrecinct);
    expectPrecinct({ precinctId: 'p1', splitId: '' }, wholePrecinct);
  });

  test('returns matching splits', () => {
    expectSplit({ precinctId: 'p2', splitId: 's0' }, splitPrecinct, 0);
    expectSplit({ precinctId: 'p2', splitId: 's1' }, splitPrecinct, 1);
  });

  test('returns undefined for a split ID query on a precinct without splits', () => {
    expectUndefined({ precinctId: 'p1', splitId: 's0' });
  });

  test('returns undefined if split not matched in precinct with splits', () => {
    expectUndefined({ precinctId: 'p2' });
    expectUndefined({ precinctId: 'p2', splitId: '' });
    expectUndefined({ precinctId: 'p2', splitId: 'dud' });
  });

  test('returns undefined for an unmatched precinct ID', () => {
    expectUndefined({ precinctId: '' });
    expectUndefined({ precinctId: 'dud' });
  });

  function expectPrecinct(
    query: PrecinctOrSplitId,
    precinct: PrecinctWithoutSplits
  ) {
    expect(findPrecinctOrSplit(precincts, query)).toEqual({ precinct });
  }

  function expectSplit(
    query: PrecinctOrSplitId,
    precinct: PrecinctWithSplits,
    splitIndex: number
  ) {
    expect(findPrecinctOrSplit(precincts, query)).toEqual({
      precinct,
      split: precinct.splits[splitIndex],
    });
  }

  function expectUndefined(query: PrecinctOrSplitId) {
    expect(findPrecinctOrSplit(precincts, query)).toBeUndefined();
  }
});

test('getOrderedCandidates returns original candidates when orderedCandidatesByContest is not set', () => {
  const ballotStyle = getBallotStyle({
    ballotStyleId: '1',
    election,
  })!;
  const candidateContest = election.contests.find(
    (c): c is CandidateContest => c.id === 'CC'
  )!;
  const candidateContestWithMoreCandidates: CandidateContest = {
    ...candidateContest,
    candidates: [
      { id: 'C', name: 'Candidate C' },
      { id: 'B', name: 'Candidate B' },
      { id: 'A', name: 'Candidate A' },
      { id: 'D', name: 'Candidate D' },
      { id: 'E', name: 'Candidate E' },
    ],
  };

  const orderedCandidates = getOrderedCandidates({
    contest: candidateContestWithMoreCandidates,
    orderings: ballotStyle.orderedCandidatesByContest,
  });

  expect(orderedCandidates).toEqual(
    candidateContestWithMoreCandidates.candidates
  );
});

test('getOrderedCandidates returns ordered candidates when specified', () => {
  const candidateContest = election.contests.find(
    (c): c is CandidateContest => c.id === 'CC'
  )!;
  const candidateContestWithMoreCandidates: CandidateContest = {
    ...candidateContest,
    candidates: [
      { id: 'C', name: 'Candidate C' },
      { id: 'B', name: 'Candidate B' },
      { id: 'A', name: 'Candidate A' },
      { id: 'D', name: 'Candidate D' },
      { id: 'E', name: 'Candidate E' },
    ],
  };

  const orderedCandidates = getOrderedCandidates({
    contest: candidateContestWithMoreCandidates,
    orderings: {
      CC: [{ id: 'A' }, { id: 'B' }, { id: 'C' }, { id: 'D' }, { id: 'E' }],
    },
  });

  expect(orderedCandidates).toEqual([
    candidateContestWithMoreCandidates.candidates[2], // A
    candidateContestWithMoreCandidates.candidates[1], // B
    candidateContestWithMoreCandidates.candidates[0], // C
    candidateContestWithMoreCandidates.candidates[3], // D
    candidateContestWithMoreCandidates.candidates[4], // E
  ]);
});

test('getOrderedCandidates handles different orderings', () => {
  const presidentContest: CandidateContest = {
    type: 'candidate',
    id: 'president',
    districtId: 'D',
    seats: 1,
    title: 'President',
    allowWriteIns: false,
    candidates: [
      { id: 'alice', name: 'Alice' },
      { id: 'bob', name: 'Bob' },
      { id: 'carol', name: 'Carol' },
    ],
  };

  const mayorContest: CandidateContest = {
    type: 'candidate',
    id: 'mayor',
    districtId: 'D',
    seats: 1,
    title: 'Mayor',
    allowWriteIns: false,
    candidates: [
      { id: 'dave', name: 'Dave' },
      { id: 'eve', name: 'Eve' },
      { id: 'frank', name: 'Frank' },
    ],
  };

  const orderings: CandidateOrderings = {
    president: [{ id: 'carol' }, { id: 'alice' }, { id: 'bob' }],
    mayor: [{ id: 'frank' }, { id: 'dave' }, { id: 'eve' }],
  };

  const orderedPresidentCandidates = getOrderedCandidates({
    contest: presidentContest,
    orderings,
  });
  const orderedMayorCandidates = getOrderedCandidates({
    contest: mayorContest,
    orderings,
  });

  expect(orderedPresidentCandidates.map((c) => c.id)).toEqual([
    'carol',
    'alice',
    'bob',
  ]);
  expect(orderedMayorCandidates.map((c) => c.id)).toEqual([
    'frank',
    'dave',
    'eve',
  ]);
});

test('getOrderedCandidates falls back to original order when no explicit ordering given', () => {
  const contest1: CandidateContest = {
    type: 'candidate',
    id: 'contest-1',
    districtId: 'D',
    seats: 1,
    title: 'Contest 1',
    allowWriteIns: false,
    candidates: [
      { id: 'alice', name: 'Alice' },
      { id: 'bob', name: 'Bob' },
    ],
  };

  const contest2: CandidateContest = {
    type: 'candidate',
    id: 'contest-2',
    districtId: 'D',
    seats: 1,
    title: 'Contest 2',
    allowWriteIns: false,
    candidates: [
      { id: 'carol', name: 'Carol' },
      { id: 'dave', name: 'Dave' },
    ],
  };

  // Only order contest-1, leave contest-2 unordered
  const orderings: CandidateOrderings = {
    'contest-1': [{ id: 'bob' }, { id: 'alice' }],
  };

  const orderedCandidates1 = getOrderedCandidates({
    contest: contest1,
    orderings,
  });
  const orderedCandidates2 = getOrderedCandidates({
    contest: contest2,
    orderings,
  });

  // contest-1 should be reordered
  expect(orderedCandidates1.map((c) => c.id)).toEqual(['bob', 'alice']);

  // contest-2 should keep original order
  expect(orderedCandidates2.map((c) => c.id)).toEqual(['carol', 'dave']);
});

test('getOrderedCandidates with primary election', () => {
  const mammalContest = electionTwoPartyPrimary.contests.find(
    (c): c is CandidateContest => c.id === 'best-animal-mammal'
  )!;

  const orderedCandidates = getOrderedCandidates({
    contest: mammalContest,
    orderings: {
      'best-animal-mammal': [
        {
          id: mammalContest.candidates[2]!.id,
          partyIds: mammalContest.candidates[2]!.partyIds,
        },
        {
          id: mammalContest.candidates[0]!.id,
          partyIds: mammalContest.candidates[0]!.partyIds,
        },
        {
          id: mammalContest.candidates[1]!.id,
          partyIds: mammalContest.candidates[1]!.partyIds,
        },
      ],
    },
  });

  expect(orderedCandidates.map((c) => c.id)).toEqual([
    mammalContest.candidates[2]!.id,
    mammalContest.candidates[0]!.id,
    mammalContest.candidates[1]!.id,
  ]);
});

test('getOrderedCandidates handles cross-endorsed candidates represented by multiple options', () => {
  // Create a candidate cross-endorsed by multiple parties
  const testContest: CandidateContest = {
    type: 'candidate',
    id: 'governor',
    districtId: 'D',
    seats: 1,
    title: 'Governor',
    allowWriteIns: false,
    candidates: [
      {
        id: 'alice',
        name: 'Alice',
        partyIds: ['party-a', 'party-b'], // Cross-endorsed by Party A and Party B
      },
      { id: 'bob', name: 'Bob', partyIds: ['party-c'] },
      { id: 'carol', name: 'Carol', partyIds: ['party-a'] },
    ],
  };

  // Create two DisplayCandidates for Alice, one for each party
  const candidates = getOrderedCandidates({
    orderings: {
      governor: [
        { id: 'alice', partyIds: ['party-a'] }, // Alice as Party A candidate
        { id: 'bob', partyIds: ['party-c'] },
        { id: 'alice', partyIds: ['party-b'] }, // Alice as Party B candidate
        { id: 'carol', partyIds: ['party-a'] },
      ],
    },
    contest: testContest,
  });

  // Should have 4 candidate entries (Alice appears twice)
  expect(candidates).toHaveLength(4);

  // Verify the candidates and their partyIds
  expect(candidates[0]).toEqual({
    id: 'alice',
    name: 'Alice',
    partyIds: ['party-a'], // Only Party A
  });
  expect(candidates[1]).toEqual({
    id: 'bob',
    name: 'Bob',
    partyIds: ['party-c'],
  });
  expect(candidates[2]).toEqual({
    id: 'alice',
    name: 'Alice',
    partyIds: ['party-b'], // Only Party B
  });
  expect(candidates[3]).toEqual({
    id: 'carol',
    name: 'Carol',
    partyIds: ['party-a'],
  });
});

test('getOrderedContests handles cross-endorsed candidates represented by one option', () => {
  // Create a candidate cross-endorsed by multiple parties
  const testContest: CandidateContest = {
    type: 'candidate',
    id: 'governor',
    districtId: 'D',
    seats: 1,
    title: 'Governor',
    allowWriteIns: false,
    candidates: [
      {
        id: 'alice',
        name: 'Alice',
        partyIds: ['party-a', 'party-b'], // Cross-endorsed by Party A and Party B
      },
      { id: 'bob', name: 'Bob', partyIds: ['party-c'] },
      { id: 'carol', name: 'Carol', partyIds: ['party-a'] },
    ],
  };

  // Create two DisplayCandidates for Alice, one for each party
  const candidates = getOrderedCandidates({
    orderings: {
      governor: [
        { id: 'alice', partyIds: ['party-a', 'party-b'] }, // Alice as Party A and B candidate
        { id: 'bob', partyIds: ['party-c'] },
        { id: 'carol', partyIds: ['party-a'] },
      ],
    },
    contest: testContest,
  });

  // Should have 3 candidate entries (Alice appears once)
  expect(candidates).toHaveLength(3);

  // Verify the candidates and their partyIds
  expect(candidates[0]).toEqual({
    id: 'alice',
    name: 'Alice',
    partyIds: ['party-a', 'party-b'], // Both Party A and B
  });
  expect(candidates[1]).toEqual({
    id: 'bob',
    name: 'Bob',
    partyIds: ['party-c'],
  });
  expect(candidates[2]).toEqual({
    id: 'carol',
    name: 'Carol',
    partyIds: ['party-a'],
  });
});

test('getSortedCandidateVote sorts votes according to ballot style rotation', () => {
  const testContest: CandidateContest = {
    type: 'candidate',
    id: 'president',
    districtId: 'D',
    seats: 3,
    title: 'President',
    allowWriteIns: false,
    candidates: [
      { id: 'alice', name: 'Alice' },
      { id: 'bob', name: 'Bob' },
      { id: 'carol', name: 'Carol' },
      { id: 'dave', name: 'Dave' },
    ],
  };

  // Vote in original order: alice, bob, carol
  const inputVote: CandidateVote = [
    { id: 'alice', name: 'Alice' },
    { id: 'bob', name: 'Bob' },
    { id: 'carol', name: 'Carol' },
  ];

  const sortedVote = getSortedCandidateVote({
    inputVote,
    contest: testContest,
    orderings: {
      president: [
        { id: 'carol' },
        { id: 'dave' },
        { id: 'alice' },
        { id: 'bob' },
      ],
    },
  });

  // Should be sorted according to ballot style ordering: carol, alice, bob
  expect(sortedVote.map((c) => c.id)).toEqual(['carol', 'alice', 'bob']);
});

test('getSortedCandidateVote preserves order when no rotation is specified', () => {
  const testContest: CandidateContest = {
    type: 'candidate',
    id: 'president',
    districtId: 'D',
    seats: 3,
    title: 'President',
    allowWriteIns: false,
    candidates: [
      { id: 'alice', name: 'Alice' },
      { id: 'bob', name: 'Bob' },
      { id: 'carol', name: 'Carol' },
    ],
  };

  const inputVote: CandidateVote = [
    { id: 'bob', name: 'Bob' },
    { id: 'carol', name: 'Carol' },
    { id: 'alice', name: 'Alice' },
  ];

  const sortedVote = getSortedCandidateVote({
    inputVote,
    contest: testContest,
    orderings: null,
  });

  // Should preserve original vote order since contest candidates will be in original order
  expect(sortedVote.map((c) => c.id)).toEqual(['alice', 'bob', 'carol']);
});

test('getSortedCandidateVote handles write-in candidates at the end', () => {
  const testContest: CandidateContest = {
    type: 'candidate',
    id: 'president',
    districtId: 'D',
    seats: 3,
    title: 'President',
    allowWriteIns: true,
    candidates: [
      { id: 'alice', name: 'Alice' },
      { id: 'bob', name: 'Bob' },
      { id: 'carol', name: 'Carol' },
    ],
  };

  // Vote includes a write-in candidate
  const inputVote: CandidateVote = [
    { id: 'write-in-John', name: 'John Doe', isWriteIn: true },
    { id: 'bob', name: 'Bob' },
    { id: 'alice', name: 'Alice' },
  ];

  const sortedVote = getSortedCandidateVote({
    inputVote,
    contest: testContest,
    orderings: {
      president: [{ id: 'carol' }, { id: 'alice' }, { id: 'bob' }],
    },
  });

  // Should sort regular candidates by ballot style order, write-in at the end
  expect(sortedVote.map((c) => c.id)).toEqual([
    'alice',
    'bob',
    'write-in-John',
  ]);
});

test('getSortedCandidateVote handles multiple write-in candidates', () => {
  const testContest: CandidateContest = {
    type: 'candidate',
    id: 'president',
    districtId: 'D',
    seats: 4,
    title: 'President',
    allowWriteIns: true,
    candidates: [
      { id: 'alice', name: 'Alice' },
      { id: 'bob', name: 'Bob' },
    ],
  };

  // Vote includes multiple write-in candidates
  const inputVote: CandidateVote = [
    { id: 'write-in-Jane', name: 'Jane Doe', isWriteIn: true },
    { id: 'alice', name: 'Alice' },
    { id: 'write-in-John', name: 'John Doe', isWriteIn: true },
    { id: 'bob', name: 'Bob' },
  ];

  const sortedVote = getSortedCandidateVote({
    inputVote,
    contest: testContest,
    orderings: { president: [{ id: 'bob' }, { id: 'alice' }] },
  });

  // Regular candidates sorted by ballot style order, write-ins preserve their relative order at the end
  expect(sortedVote.map((c) => c.id)).toEqual([
    'bob',
    'alice',
    'write-in-Jane',
    'write-in-John',
  ]);
});

test('getSortedCandidateVote handles only write-in votes', () => {
  const testContest: CandidateContest = {
    type: 'candidate',
    id: 'president',
    districtId: 'D',
    seats: 2,
    title: 'President',
    allowWriteIns: true,
    candidates: [
      { id: 'alice', name: 'Alice' },
      { id: 'bob', name: 'Bob' },
    ],
  };

  // Vote only contains write-in candidates
  const inputVote: CandidateVote = [
    { id: 'write-in-John', name: 'John Doe', isWriteIn: true },
    { id: 'write-in-Jane', name: 'Jane Doe', isWriteIn: true },
  ];

  const sortedVote = getSortedCandidateVote({
    inputVote,
    contest: testContest,
    orderings: { president: [{ id: 'bob' }, { id: 'alice' }] },
  });

  // Should preserve original order of write-ins
  expect(sortedVote.map((c) => c.id)).toEqual([
    'write-in-John',
    'write-in-Jane',
  ]);
});

test('getSortedCandidateVote handles empty vote', () => {
  const testContest: CandidateContest = {
    type: 'candidate',
    id: 'president',
    districtId: 'D',
    seats: 2,
    title: 'President',
    allowWriteIns: false,
    candidates: [
      { id: 'alice', name: 'Alice' },
      { id: 'bob', name: 'Bob' },
    ],
  };

  const inputVote: CandidateVote = [];

  const sortedVote = getSortedCandidateVote({
    inputVote,
    contest: testContest,
    orderings: { president: [{ id: 'bob' }, { id: 'alice' }] },
  });

  expect(sortedVote).toEqual([]);
});

test('election validation throws when orderedCandidatesByContest references non-existent contest', () => {
  const candidateContest = election.contests.find(
    (c): c is CandidateContest => c.type === 'candidate'
  )!;

  const invalidElection: Election = {
    ...election,
    ballotStyles: [
      {
        ...election.ballotStyles[0]!,
        orderedCandidatesByContest: {
          'non-existent-contest': [{ id: candidateContest.candidates[0]!.id }],
        },
      },
    ],
  };

  const result = safeParseElection(invalidElection);
  expect(result.err()?.message).toContain('.non-existent-contest');
  expect(result.err()?.message).toContain('No matching contest found');
});

test('fails validation when candidate orderings reference non-candidate contest', () => {
  const candidateContest = election.contests.find(
    (c): c is CandidateContest => c.type === 'candidate'
  )!;
  const nonCandidateContest = election.contests.find(
    (c) => c.type !== 'candidate'
  )!;

  const invalidElection: Election = {
    ...election,
    ballotStyles: [
      {
        ...election.ballotStyles[0]!,
        orderedCandidatesByContest: {
          [nonCandidateContest.id]: [
            { id: candidateContest.candidates[0]!.id },
          ],
        },
      },
    ],
  };

  const result = safeParseElection(invalidElection);
  expect(result.err()?.message).toContain(`.${nonCandidateContest.id}`);
  expect(result.err()?.message).toContain(`Non-candidate contest ordering`);
});

test('election validation throws when orderedCandidatesByContest references non-existent candidate', () => {
  const candidateContest = election.contests.find(
    (c): c is CandidateContest => c.type === 'candidate'
  )!;

  const invalidElection: Election = {
    ...election,
    ballotStyles: [
      {
        ...election.ballotStyles[0]!,
        orderedCandidatesByContest: {
          [candidateContest.id]: [
            { id: 'non-existent-candidate' },
            { id: candidateContest.candidates[0]!.id },
          ],
        },
      },
    ],
  };

  const result = safeParseElection(invalidElection);
  expect(result.err()?.message).toContain('.non-existent-candidate');
  expect(result.err()?.message).toContain(
    'Ordered candidate not found in base contest'
  );
});

test('fails validation on candidate ordering with missing candidate', () => {
  const candidateContest = election.contests.find(
    (c): c is CandidateContest => c.type === 'candidate'
  )!;

  const invalidElection: Election = {
    ...election,
    ballotStyles: [
      {
        ...election.ballotStyles[0]!,
        orderedCandidatesByContest: {
          [candidateContest.id]: [{ id: 'candidate-1' }, { id: 'candidate-3' }],
        },
      },
    ],
    contests: [
      {
        ...candidateContest,
        candidates: [
          { id: 'candidate-1', name: 'C1', partyIds: [] },
          { id: 'candidate-2', name: 'C2', partyIds: [] },
          { id: 'candidate-3', name: 'C3', partyIds: [] },
        ],
      },
    ],
  };

  const result = safeParseElection(invalidElection);
  expect(result.err()?.message).toContain(`.${candidateContest.id}`);
  expect(result.err()?.message).toContain(
    '.candidate-2: Candidate missing in ballot style ordering'
  );
});

test('election validation throws when orderedCandidatesByContest has mismatched party IDs', () => {
  const candidateContest = election.contests.find(
    (c): c is CandidateContest => c.type === 'candidate'
  )!;

  // Create election with a candidate that has party IDs
  const testElection: Election = {
    ...election,
    contests: [
      {
        ...candidateContest,
        candidates: [
          {
            id: 'candidate-1',
            name: 'Candidate 1',
            partyIds: ['party-1', 'party-2'],
          },
          {
            id: 'candidate-2',
            name: 'Candidate 2',
            partyIds: ['party-3'],
          },
        ],
      },
    ],
    ballotStyles: [
      {
        ...election.ballotStyles[0]!,
        orderedCandidatesByContest: {
          [candidateContest.id]: [
            // Wrong party IDs - should be ['party-1', 'party-2']
            { id: 'candidate-1', partyIds: ['party-1'] },
            { id: 'candidate-2', partyIds: ['party-3'] },
            { id: 'candidate-1', partyIds: ['party-1'] },
          ],
        },
      },
    ],
  };

  const result = safeParseElection(testElection);
  expect(result.err()?.message).toContain('.candidate-1');
  expect(result.err()?.message).toContain(
    'has aggregate party IDs [party-1, party-1]'
  );
  expect(result.err()?.message).toContain(
    'but candidate in contest has party IDs [party-1, party-2]'
  );
});

test('election validation throws when orderedCandidatesByContest has extra party IDs', () => {
  const candidateContest = election.contests.find(
    (c): c is CandidateContest => c.type === 'candidate'
  )!;

  const testElection: Election = {
    ...election,
    contests: [
      {
        ...candidateContest,
        candidates: [
          {
            id: 'candidate-1',
            name: 'Candidate 1',
            partyIds: ['party-1'],
          },
          {
            id: 'candidate-2',
            name: 'Candidate 2',
          },
        ],
      },
    ],
    ballotStyles: [
      {
        ...election.ballotStyles[0]!,
        orderedCandidatesByContest: {
          [candidateContest.id]: [
            // Extra party IDs - should be ['party-1']
            { id: 'candidate-1', partyIds: ['party-1', 'party-2'] },
            { id: 'candidate-2', partyIds: ['party-1'] },
          ],
        },
      },
    ],
  };

  const result = safeParseElection(testElection);
  expect(result.err()?.message).toContain('.candidate-1');
  expect(result.err()?.message).toContain(
    '.candidate-1: Ordered candidate has aggregate party IDs ' +
      '[party-1, party-2], but candidate in contest has party IDs [party-1]'
  );
  expect(result.err()?.message).toContain(
    '.candidate-2: Ordered candidate has aggregate party IDs ' +
      '[party-1], but candidate in contest has party IDs []'
  );
});

test('election validation succeeds when orderedCandidatesByContest party IDs match', () => {
  // Use electionTwoPartyPrimary which has candidates with party IDs
  const mammalContest = electionTwoPartyPrimary.contests.find(
    (c): c is CandidateContest => c.id === 'best-animal-mammal'
  )!;

  const testElection: Election = {
    ...electionTwoPartyPrimary,
    ballotStyles: electionTwoPartyPrimary.ballotStyles.map((bs) => ({
      ...bs,
      orderedCandidatesByContest: {
        'best-animal-mammal': mammalContest.candidates.map((c) => ({
          id: c.id,
          partyIds: c.partyIds,
        })),
      },
    })),
  };

  const result = safeParseElection(testElection);
  expect(result).toEqual(
    ok(
      expect.objectContaining({
        id: electionTwoPartyPrimary.id,
      })
    )
  );
});

test('fails validation when multiple/cross-endorsed candidates appear with no party ID', () => {
  const candidateContest = election.contests.find(
    (c): c is CandidateContest => c.type === 'candidate'
  )!;

  const parties: Party[] = [
    { id: 'party-1', abbrev: '1', fullName: 'Party One', name: 'Party 1' },
    { id: 'party-2', abbrev: '2', fullName: 'Party Two', name: 'Party 2' },
  ];

  const contests: CandidateContest[] = [
    {
      ...candidateContest,
      id: 'contest1',
      candidates: [
        { id: 'candidate-1', name: 'C1', partyIds: ['party-1'] },
        { id: 'candidate-2', name: 'C2', partyIds: ['party-1', 'party-2'] },
        { id: 'candidate-3', name: 'C3' },
      ],
    },
  ];

  {
    const result = safeParseElection({
      ...election,
      contests,
      ballotStyles: [
        {
          ...election.ballotStyles[0]!,
          orderedCandidatesByContest: {
            contest1: [
              { id: 'candidate-1', partyIds: [] },
              { id: 'candidate-1', partyIds: ['party-1'] },

              { id: 'candidate-2', partyIds: [] },
              { id: 'candidate-2', partyIds: ['party-1', 'party-2'] },

              { id: 'candidate-3' },
              { id: 'candidate-3' },
            ],
          },
        },
      ],
      parties,
    });
    expect(result.err()?.message).toContain('.contest1');
    expect(result.err()?.message).toContain(
      '.candidate-1: Party ID missing for a cross-endorsed candidate instance.'
    );
    expect(result.err()?.message).toContain(
      '.candidate-2: Party ID missing for a cross-endorsed candidate instance.'
    );
    expect(result.err()?.message).toContain(
      '.candidate-3: Duplicate ordered candidate instance.'
    );
  }
});

test('passes validation when ordered candidates have party IDs that match base candidate', () => {
  const candidateContest = election.contests.find(
    (c): c is CandidateContest => c.type === 'candidate'
  )!;

  const testElection: Election = {
    ...election,
    contests: [
      {
        ...candidateContest,
        candidates: [
          { id: 'candidate-1', name: 'C1', partyIds: ['party-1', 'party-2'] },
          { id: 'candidate-2', name: 'C2', partyIds: ['party-2', 'party-3'] },
          { id: 'candidate-3', name: 'C3' },
        ],
      },
    ],
    ballotStyles: [
      {
        ...election.ballotStyles[0]!,
        orderedCandidatesByContest: {
          [candidateContest.id]: [
            { id: 'candidate-1', partyIds: ['party-1', 'party-2'] },
            { id: 'candidate-2', partyIds: ['party-3'] },
            { id: 'candidate-3' },
            { id: 'candidate-2', partyIds: ['party-2'] },
          ],
        },
      },
    ],
    parties: [
      { id: 'party-1', abbrev: '1', fullName: 'Party One', name: 'Party 1' },
      { id: 'party-2', abbrev: '2', fullName: 'Party Two', name: 'Party 2' },
      { id: 'party-3', abbrev: '3', fullName: 'Party Three', name: 'Party 3' },
    ],
  };

  const result = safeParseElection(testElection);
  expect(result).toEqual(ok(expect.objectContaining({ id: testElection.id })));
});

test('polling places schema', () => {
  safeParse(PollingPlacesSchema, []).unsafeUnwrapErr();

  safeParse(PollingPlacesSchema, [
    {
      id: '',
      name: 'invalid id',
      precincts: {},
      type: 'election_day',
    },
  ]).unsafeUnwrapErr();

  safeParse(PollingPlacesSchema, [
    {
      id: 'duplicate-id',
      name: 'place',
      precincts: {},
      type: 'absentee',
    },
    {
      id: 'duplicate-id',
      name: 'place',
      precincts: {},
      type: 'election_day',
    },
  ]).unsafeUnwrapErr();

  safeParse(PollingPlacesSchema, [
    {
      id: 'place-1',
      name: 'invalid type',
      precincts: {},
      type: 'mail_in',
    },
  ]).unsafeUnwrapErr();

  expect(
    safeParse(PollingPlacesSchema, [
      {
        id: 'place-1',
        name: 'place',
        precincts: {
          p1: { type: 'whole' },
        },
        type: 'election_day',
      },
      {
        id: 'place-2',
        name: 'place',
        precincts: {
          p1: { type: 'whole' },
          p2: { type: 'partial', splitIds: ['s1'] },
        },
        type: 'early_voting',
      },
    ])
  ).toEqual(
    ok<PollingPlace[], unknown>([
      {
        id: 'place-1',
        name: 'place',
        precincts: {
          p1: { type: 'whole' },
        },
        type: 'election_day',
      },
      {
        id: 'place-2',
        name: 'place',
        precincts: {
          p1: { type: 'whole' },
          p2: { type: 'partial', splitIds: ['s1'] },
        },
        type: 'early_voting',
      },
    ])
  );
});

test('fails contest validation if candidate has repeated party IDs', () => {
  const candidateContest = election.contests.find(
    (c): c is CandidateContest => c.type === 'candidate'
  )!;

  const testElection: Election = {
    ...election,
    contests: [
      {
        ...candidateContest,
        candidates: [
          {
            id: 'candidate-1',
            name: 'Candidate 1',
            partyIds: ['party-1', 'party-1'],
          },
        ],
      },
    ],
    parties: [
      { id: 'party-1', abbrev: '1', fullName: 'Party One', name: 'Party 1' },
    ],
  };

  const result = safeParseElection(testElection);
  expect(result.err()?.message).toContain('contests.0.candidates.0.partyIds.1');
  expect(result.err()?.message).toContain(
    `Candidate party 'party-1' is repeated`
  );
});
