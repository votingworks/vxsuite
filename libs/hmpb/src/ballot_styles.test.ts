import { describe, expect, test, vi, beforeEach, afterEach } from 'vitest';
import { assert, typedAs } from '@votingworks/basics';
import {
  type Contest,
  type District,
  type DistrictId,
  type Party,
  type PartyId,
  LanguageCode,
  type Precinct,
  type PrecinctSplit,
  type BallotStyle,
  type YesNoContest,
  type PrimaryElectionType,
} from '@votingworks/types';
import {
  ballotStyleHasPrecinctOrSplit,
  generateBallotStyleGroupId,
  generateBallotStyleId,
} from '@votingworks/utils';
import {
  closedPrimaryConfig,
  COMBINED_PRIMARY_CONFIG,
  GENERAL_ELECTION_CONFIG,
  generateBallotStyles,
  makeElectionTypeConfig,
  NON_PARTISAN_BALLOT_PARTY,
  primaryTypeFromElectionConfig,
  type BallotParty,
  type ElectionTypeConfig,
} from './ballot_styles.ts';
import * as ballotRotation from './ballot_rotation.ts';
import type { CandidateOrdering } from './types.ts';

function makeContest(
  id: string,
  districtId: DistrictId,
  partyId?: PartyId
): Contest {
  return {
    id,
    districtId,
    type: 'candidate',
    title: id,
    candidates: [
      { id: 'candidate-1', name: 'A' },
      { id: 'candidate-2', name: 'B' },
      { id: 'candidate-3', name: 'C' },
    ],
    allowWriteIns: true,
    seats: 1,
    partyId,
  };
}

describe('generateBallotStyles()', () => {
  // Spy on getAllPossibleCandidateOrderings so we can mock it in specific tests
  let mockGetAllPossibleCandidateOrderings = vi.spyOn(
    ballotRotation,
    'getAllPossibleCandidateOrderings'
  );

  beforeEach(() => {
    // Create a fresh spy before each test that calls through to the original implementation
    mockGetAllPossibleCandidateOrderings = vi.spyOn(
      ballotRotation,
      'getAllPossibleCandidateOrderings'
    );
  });

  afterEach(() => {
    // Restore the original implementation after each test
    mockGetAllPossibleCandidateOrderings.mockRestore();
  });

  const { ENGLISH, SPANISH } = LanguageCode;

  const district1: District = {
    id: 'district-1',
    name: 'District 1',
  };
  const district2: District = {
    id: 'district-2',
    name: 'District 2',
  };
  const district3NoContests: District = {
    id: 'district-3',
    name: 'District 3',
  };

  const partyA: Party = {
    id: 'party-A',
    name: 'Party A',
    fullName: 'Party A',
    abbrev: 'A',
  };
  const partyB: Party = {
    id: 'party-B',
    name: 'Party B',
    fullName: 'Party B',
    abbrev: 'B',
  };
  const partyC: Party = {
    id: 'party-C',
    name: 'Party C',
    fullName: 'Party C',
    abbrev: 'C',
  };

  const precinct1District1: Precinct = {
    id: 'precinct-1',
    name: 'A - Precinct 1',
    districtIds: [district1.id],
  };
  const precinct2District2: Precinct = {
    id: 'precinct-2',
    name: 'B - Precinct 2',
    districtIds: [district2.id],
  };

  const precinct3Splits = {
    district1And2: typedAs<PrecinctSplit>({
      id: 'precinct-3-split-1',
      name: 'Precinct 2 - Split 1',
      districtIds: [district1.id, district2.id],
    }),
    district1Only: typedAs<PrecinctSplit>({
      id: 'precinct-2-split-2',
      name: 'Precinct 2 - Split 2',
      // Should share a ballot style with precinct-1, since same districts assigned
      districtIds: [district1.id],
    }),
    noDistricts: typedAs<PrecinctSplit>({
      id: 'precinct-2-split-4',
      name: 'Precinct 2 - Split 3',
      // Shouldn't get a ballot style, since no districts assigned
      districtIds: [],
    }),
    noContests: typedAs<PrecinctSplit>({
      id: 'precinct-2-split-5',
      name: 'Precinct 2 - Split 5',
      // Shouldn't get a ballot style, since no contests assigned
      districtIds: [district3NoContests.id],
    }),
  } as const;
  const precinct3District1And2: Precinct = {
    id: 'precinct-3-with-splits',
    name: 'C - Precinct 3 - With Splits',
    splits: Object.values(precinct3Splits),
  };

  const precinct4NoDistricts: Precinct = {
    id: 'precinct-4',
    name: 'D - Precinct 4',
    // Shouldn't get a ballot style, since no districts assigned
    districtIds: [],
  };

  const precinct5NoContests: Precinct = {
    id: 'precinct-5',
    name: 'E - Precinct 5',
    // Shouldn't get a ballot style, since no contests assigned
    districtIds: [district3NoContests.id],
  };

  const generalContest1 = makeContest('contest-1', district1.id);
  const generalContest2 = makeContest('contest-2', district2.id);

  /* oxlint-disable vx/gts-identifiers */
  const partyAContest1 = makeContest('contest-1A', district1.id, partyA.id);
  const partyAContest2 = makeContest('contest-2A', district2.id, partyA.id);
  const partyBContest1 = makeContest('contest-1B', district1.id, partyB.id);
  const partyBContest2 = makeContest('contest-2B', district2.id, partyB.id);
  /* oxlint-enable vx/gts-identifiers */

  const ballotMeasure: YesNoContest = {
    id: 'measure-1',
    description: 'bar',
    districtId: district1.id,
    options: [
      { id: 'yes', label: 'Yes' },
      { id: 'no', label: 'No' },
    ],
    title: 'Foo',
    type: 'yesno',
  };

  interface BallotStyleSpec {
    contests: { [id: string]: Contest[] };
    election: ElectionTypeConfig;
    name: string;
    parties: Party[];
  }

  // General and combined ballot primary elections share the same ballot style generation
  // logic: one ballot style per precinct/district group, no partyId. Partisan
  // contests in combined ballot primaries don't affect ballot style partitioning.
  const generalAndCombinedBallotPrimaryCases: BallotStyleSpec[] = [
    {
      name: 'general',
      election: GENERAL_ELECTION_CONFIG,
      contests: {
        [district1.id]: [generalContest1, ballotMeasure],
        [district2.id]: [generalContest2],
      },
      parties: [],
    },
    {
      name: 'combined ballot primary',
      election: COMBINED_PRIMARY_CONFIG,
      contests: {
        [district1.id]: [partyAContest1, partyBContest1, ballotMeasure],
        [district2.id]: [partyAContest2, partyBContest2],
      },
      parties: [partyA, partyB],
    },
  ];

  test.each(generalAndCombinedBallotPrimaryCases)(
    '$name election, no splits, default rotation',
    ({ election, contests, parties }) => {
      const ballotLanguageConfigs = [
        { languages: [ENGLISH] },
        { languages: [ENGLISH, SPANISH] },
      ];
      const { ballotStyles, candidateOrderings } = generateBallotStyles({
        ballotLanguageConfigs,
        contests: Object.values(contests).flat(),
        election,
        parties,
        precincts: [
          precinct1District1,
          precinct2District2,
          precinct4NoDistricts,
          precinct5NoContests,
        ],
        ballotTemplateId: 'VxDefaultBallot',
        electionId: 'test-election',
      });

      const expectedBallotStyles: BallotStyle[] = [
        ...ballotLanguageConfigs.map<BallotStyle>(({ languages }) => ({
          id: generateBallotStyleId({ ballotStyleIndex: 1, languages }),
          groupId: generateBallotStyleGroupId({ ballotStyleIndex: 1 }),
          districts: [district1.id],
          languages,
          precincts: [precinct1District1.id],
          orderedCandidatesByContest: Object.fromEntries(
            contests[district1.id]!.filter(isCandidateContest).map(
              (contest) => [
                contest.id,
                [
                  { id: 'candidate-1' },
                  { id: 'candidate-2' },
                  { id: 'candidate-3' },
                ],
              ]
            )
          ),
        })),
        ...ballotLanguageConfigs.map<BallotStyle>(({ languages }) => ({
          id: generateBallotStyleId({ ballotStyleIndex: 2, languages }),
          groupId: generateBallotStyleGroupId({ ballotStyleIndex: 2 }),
          districts: [district2.id],
          languages,
          precincts: [precinct2District2.id],
          orderedCandidatesByContest: Object.fromEntries(
            contests[district2.id]!.filter(isCandidateContest).map(
              (contest) => [
                contest.id,
                [
                  { id: 'candidate-1' },
                  { id: 'candidate-2' },
                  { id: 'candidate-3' },
                ],
              ]
            )
          ),
        })),
      ];

      expect(ballotStyles).toEqual(
        expectedBallotStyles.map<BallotStyle>((bs) => ({
          ...bs,
          orderedCandidatesByContest: undefined,
        }))
      );

      for (const bs of expectedBallotStyles) {
        expect(candidateOrderings.get(bs.groupId)).toEqual(
          bs.orderedCandidatesByContest
        );
      }
    }
  );

  test.each(generalAndCombinedBallotPrimaryCases)(
    '$name election, split precincts, default rotation',
    ({ election, contests, parties }) => {
      const ballotLanguageConfigs = [
        { languages: [ENGLISH] },
        { languages: [ENGLISH, SPANISH] },
      ];
      const { ballotStyles, candidateOrderings } = generateBallotStyles({
        ballotLanguageConfigs,
        contests: Object.values(contests).flat(),
        election,
        parties,
        precincts: [
          precinct1District1,
          precinct4NoDistricts,
          precinct5NoContests,
          precinct3District1And2,
        ],
        ballotTemplateId: 'VxDefaultBallot',
        electionId: 'test-election',
      });

      const expectedBallotStyles: BallotStyle[] = [
        ...ballotLanguageConfigs.map<BallotStyle>(({ languages }) => ({
          id: generateBallotStyleId({ ballotStyleIndex: 1, languages }),
          groupId: generateBallotStyleGroupId({ ballotStyleIndex: 1 }),
          districts: [district1.id],
          languages,
          precincts: [precinct1District1.id, precinct3District1And2.id],
          orderedCandidatesByContest: Object.fromEntries(
            contests[district1.id]!.filter(isCandidateContest).map(
              (contest) => [
                contest.id,
                [
                  { id: 'candidate-1' },
                  { id: 'candidate-2' },
                  { id: 'candidate-3' },
                ],
              ]
            )
          ),
        })),
        ...ballotLanguageConfigs.map<BallotStyle>(({ languages }) => ({
          id: generateBallotStyleId({ ballotStyleIndex: 2, languages }),
          groupId: generateBallotStyleGroupId({ ballotStyleIndex: 2 }),
          districts: [district1.id, district2.id],
          languages,
          precincts: [precinct3District1And2.id],
          orderedCandidatesByContest: Object.fromEntries(
            [...contests[district1.id]!, ...contests[district2.id]!]
              .filter(isCandidateContest)
              .map((contest) => [
                contest.id,
                [
                  { id: 'candidate-1' },
                  { id: 'candidate-2' },
                  { id: 'candidate-3' },
                ],
              ])
          ),
        })),
      ];

      expect(ballotStyles).toEqual(
        expectedBallotStyles.map<BallotStyle>((bs) => ({
          ...bs,
          orderedCandidatesByContest: undefined,
        }))
      );

      for (const bs of expectedBallotStyles) {
        expect(candidateOrderings.get(bs.groupId)).toEqual(
          bs.orderedCandidatesByContest
        );
      }
    }
  );

  test.each(generalAndCombinedBallotPrimaryCases)(
    '$name election, split precincts, rotation by precinct',
    ({ election, contests, parties }) => {
      const ballotLanguageConfigs = [
        { languages: [ENGLISH] },
        { languages: [ENGLISH, SPANISH] },
      ];
      mockGetAllPossibleCandidateOrderings.mockImplementation((_, params) =>
        ballotRotation.getCandidateOrderingByPrecinctAlphabetical(params)
      );

      const { ballotStyles, candidateOrderings } = generateBallotStyles({
        ballotLanguageConfigs,
        contests: Object.values(contests).flat(),
        election,
        parties,
        precincts: [
          precinct1District1,
          precinct3District1And2,
          precinct4NoDistricts,
          precinct5NoContests,
        ],
        ballotTemplateId: 'VxDefaultBallot',
        electionId: 'test-election',
      });

      const expectedBallotStyles: BallotStyle[] = [
        ...ballotLanguageConfigs.map<BallotStyle>(({ languages }) => ({
          id: generateBallotStyleId({
            ballotStyleIndex: 1,
            rotationIndex: 1,
            languages,
          }),
          groupId: generateBallotStyleGroupId({
            ballotStyleIndex: 1,
            rotationIndex: 1,
          }),
          districts: [district1.id],
          languages,
          precincts: [precinct1District1.id],
          orderedCandidatesByContest: Object.fromEntries(
            contests[district1.id]!.filter(isCandidateContest).map(
              (contest) => [
                contest.id,
                [
                  { id: 'candidate-1' },
                  { id: 'candidate-2' },
                  { id: 'candidate-3' },
                ],
              ]
            )
          ),
        })),
        ...ballotLanguageConfigs.map<BallotStyle>(({ languages }) => ({
          id: generateBallotStyleId({
            ballotStyleIndex: 1,
            rotationIndex: 2,
            languages,
          }),
          groupId: generateBallotStyleGroupId({
            ballotStyleIndex: 1,
            rotationIndex: 2,
          }),
          districts: [district1.id],
          languages,
          precincts: [precinct3District1And2.id],
          orderedCandidatesByContest: Object.fromEntries(
            contests[district1.id]!.filter(isCandidateContest).map(
              (contest) => [
                contest.id,
                [
                  { id: 'candidate-3' },
                  { id: 'candidate-1' },
                  { id: 'candidate-2' },
                ],
              ]
            )
          ),
        })),
        ...ballotLanguageConfigs.map<BallotStyle>(({ languages }) => ({
          id: generateBallotStyleId({ ballotStyleIndex: 2, languages }),
          groupId: generateBallotStyleGroupId({ ballotStyleIndex: 2 }),
          districts: [district1.id, district2.id],
          languages,
          precincts: [precinct3District1And2.id],
          orderedCandidatesByContest: Object.fromEntries(
            [...contests[district1.id]!, ...contests[district2.id]!]
              .filter(isCandidateContest)
              .map((contest) => [
                contest.id,
                [
                  { id: 'candidate-3' },
                  { id: 'candidate-1' },
                  { id: 'candidate-2' },
                ],
              ])
          ),
        })),
      ];

      expect(ballotStyles).toEqual(
        expectedBallotStyles.map<BallotStyle>((bs) => ({
          ...bs,
          orderedCandidatesByContest: undefined,
        }))
      );

      for (const bs of expectedBallotStyles) {
        expect(candidateOrderings.get(bs.groupId)).toEqual(
          bs.orderedCandidatesByContest
        );
      }
    }
  );

  test('primary election, no splits, default rotation', () => {
    const ballotLanguageConfigs = [
      { languages: [ENGLISH] },
      { languages: [ENGLISH, SPANISH] },
    ];
    const { ballotStyles, candidateOrderings } = generateBallotStyles({
      ballotLanguageConfigs,
      contests: [
        partyAContest1,
        partyAContest2,
        partyBContest1,
        partyBContest2,
      ],
      election: closedPrimaryConfig({ withNonPartisanBallots: false }),
      parties: [partyA, partyB, partyC],
      precincts: [
        precinct1District1,
        precinct2District2,
        precinct4NoDistricts,
        precinct5NoContests,
      ],
      ballotTemplateId: 'VxDefaultBallot',
      electionId: 'test-election',
    });

    const expectedBallotStyles: BallotStyle[] = [
      ...ballotLanguageConfigs.map<BallotStyle>(({ languages }) => ({
        id: generateBallotStyleId({
          ballotStyleIndex: 1,
          languages,
          party: partyA,
        }),
        groupId: generateBallotStyleGroupId({
          ballotStyleIndex: 1,
          party: partyA,
        }),
        districts: [district1.id],
        languages,
        partyId: partyA.id,
        precincts: [precinct1District1.id],
        orderedCandidatesByContest: {
          [partyAContest1.id]: [
            { id: 'candidate-1' },
            { id: 'candidate-2' },
            { id: 'candidate-3' },
          ],
          [partyBContest1.id]: [
            { id: 'candidate-1' },
            { id: 'candidate-2' },
            { id: 'candidate-3' },
          ],
        },
      })),
      ...ballotLanguageConfigs.map<BallotStyle>(({ languages }) => ({
        id: generateBallotStyleId({
          ballotStyleIndex: 1,
          languages,
          party: partyB,
        }),
        groupId: generateBallotStyleGroupId({
          ballotStyleIndex: 1,
          party: partyB,
        }),
        districts: [district1.id],
        languages,
        partyId: partyB.id,
        precincts: [precinct1District1.id],
        orderedCandidatesByContest: {
          [partyAContest1.id]: [
            { id: 'candidate-1' },
            { id: 'candidate-2' },
            { id: 'candidate-3' },
          ],
          [partyBContest1.id]: [
            { id: 'candidate-1' },
            { id: 'candidate-2' },
            { id: 'candidate-3' },
          ],
        },
      })),
      ...ballotLanguageConfigs.map<BallotStyle>(({ languages }) => ({
        id: generateBallotStyleId({
          ballotStyleIndex: 2,
          languages,
          party: partyA,
        }),
        groupId: generateBallotStyleGroupId({
          ballotStyleIndex: 2,
          party: partyA,
        }),
        districts: [district2.id],
        languages,
        partyId: partyA.id,
        precincts: [precinct2District2.id],
        orderedCandidatesByContest: {
          [partyAContest2.id]: [
            { id: 'candidate-1' },
            { id: 'candidate-2' },
            { id: 'candidate-3' },
          ],
          [partyBContest2.id]: [
            { id: 'candidate-1' },
            { id: 'candidate-2' },
            { id: 'candidate-3' },
          ],
        },
      })),
      ...ballotLanguageConfigs.map<BallotStyle>(({ languages }) => ({
        id: generateBallotStyleId({
          ballotStyleIndex: 2,
          languages,
          party: partyB,
        }),
        groupId: generateBallotStyleGroupId({
          ballotStyleIndex: 2,
          party: partyB,
        }),
        districts: [district2.id],
        languages,
        partyId: partyB.id,
        precincts: [precinct2District2.id],
        orderedCandidatesByContest: {
          [partyAContest2.id]: [
            { id: 'candidate-1' },
            { id: 'candidate-2' },
            { id: 'candidate-3' },
          ],
          [partyBContest2.id]: [
            { id: 'candidate-1' },
            { id: 'candidate-2' },
            { id: 'candidate-3' },
          ],
        },
      })),
    ];

    expect(ballotStyles).toEqual(
      expectedBallotStyles.map<BallotStyle>((bs) => ({
        ...bs,
        orderedCandidatesByContest: undefined,
      }))
    );

    for (const bs of expectedBallotStyles) {
      expect(candidateOrderings.get(bs.groupId)).toEqual(
        bs.orderedCandidatesByContest
      );
    }
  });

  describe('closed primary, withNonPartisanBallots = true', () => {
    type ClosedPrimaryStyleSpec = [
      ballotStyleIndex: number,
      languages: LanguageCode[],
      party: BallotParty,
      districts: District[],
      precincts: Precinct[],
    ];

    function expectStylesEqual(
      actual: BallotStyle[],
      expected: ClosedPrimaryStyleSpec[]
    ) {
      expect(actual).toEqual(
        expected.map(
          ([ballotStyleIndex, languages, party, districts, precincts]) => ({
            id: generateBallotStyleId({ ballotStyleIndex, languages, party }),
            groupId: generateBallotStyleGroupId({ ballotStyleIndex, party }),
            districts: districts.map((d) => d.id),
            languages,
            partyId: party.id,
            precincts: precincts.map((p) => p.id),
          })
        )
      );
    }

    const precinct1 = precinct1District1;
    const precinct2 = precinct2District2;

    test('adds nonpartisan styles', () => {
      const split1: PrecinctSplit = {
        id: 'precinct-3-split-1',
        name: 'Precinct 3 - Split 1',
        districtIds: [district1.id],
      };

      const split2: PrecinctSplit = {
        id: 'precinct-3-split-2',
        name: 'Precinct 3 - Split 2',
        districtIds: [district2.id],
      };

      const splitPrecinct: Precinct = {
        id: 'precinct-with-splits',
        name: 'Precinct With Splits',
        splits: [split1, split2],
      };

      const languages = [ENGLISH, SPANISH];
      const { ballotStyles } = generateBallotStyles({
        ballotLanguageConfigs: languages.map((l) => ({ languages: [l] })),
        contests: [
          partyAContest1,
          partyBContest1,
          ballotMeasure,
          generalContest2,
        ],
        election: closedPrimaryConfig({ withNonPartisanBallots: true }),
        parties: [partyA, partyB],
        precincts: [precinct1, splitPrecinct],
        ballotTemplateId: 'VxDefaultBallot',
        electionId: 'test-election',
      });

      const NON_PARTISAN = NON_PARTISAN_BALLOT_PARTY;
      expect(NON_PARTISAN.id).toBeUndefined();

      expectStylesEqual(ballotStyles, [
        [1, [ENGLISH], partyA, [district1], [precinct1, splitPrecinct]],
        [1, [SPANISH], partyA, [district1], [precinct1, splitPrecinct]],

        [1, [ENGLISH], partyB, [district1], [precinct1, splitPrecinct]],
        [1, [SPANISH], partyB, [district1], [precinct1, splitPrecinct]],

        // Covers `ballotMeasure`:
        [1, [ENGLISH], NON_PARTISAN, [district1], [precinct1, splitPrecinct]],
        [1, [SPANISH], NON_PARTISAN, [district1], [precinct1, splitPrecinct]],

        // Covers `generalContest2`:
        [2, [ENGLISH], NON_PARTISAN, [district2], [splitPrecinct]],
        [2, [SPANISH], NON_PARTISAN, [district2], [splitPrecinct]],
      ]);
    });

    test('omits nonpartisan styles when no nonpartisan contests exist', () => {
      const languages = [ENGLISH, SPANISH];
      const { ballotStyles } = generateBallotStyles({
        ballotLanguageConfigs: languages.map((l) => ({ languages: [l] })),
        contests: [partyAContest1, partyBContest1, partyAContest2],
        election: closedPrimaryConfig({ withNonPartisanBallots: true }),
        parties: [partyA, partyB],
        precincts: [precinct1, precinct2],
        ballotTemplateId: 'VxDefaultBallot',
        electionId: 'test-election',
      });

      expectStylesEqual(ballotStyles, [
        [1, [ENGLISH], partyA, [district1], [precinct1]],
        [1, [SPANISH], partyA, [district1], [precinct1]],

        [1, [ENGLISH], partyB, [district1], [precinct1]],
        [1, [SPANISH], partyB, [district1], [precinct1]],

        [2, [ENGLISH], partyA, [district2], [precinct2]],
        [2, [SPANISH], partyA, [district2], [precinct2]],
      ]);
    });
  });

  describe('closed primary with rotation, withNonPartisanBallots = true', () => {
    type ClosedPrimaryRotatedStyleSpec = [
      ballotStyleIndex: number,
      rotationIndex: number,
      party: BallotParty,
      districts: District[],
      precincts: Precinct[],
    ];

    const languages = [ENGLISH];

    function expectStylesEqual(
      actual: BallotStyle[],
      expected: ClosedPrimaryRotatedStyleSpec[]
    ) {
      expect(actual).toEqual(
        expected.map(
          ([ballotStyleIndex, rotationIndex, party, districts, precincts]) => ({
            id: generateBallotStyleId({
              ballotStyleIndex,
              languages,
              party,
              rotationIndex,
            }),
            groupId: generateBallotStyleGroupId({
              ballotStyleIndex,
              party,
              rotationIndex,
            }),
            districts: districts.map((d) => d.id),
            languages,
            partyId: party.id,
            precincts: precincts.map((p) => p.id),
          })
        )
      );
    }

    const precinct1 = precinct1District1;
    const precinct2 = precinct2District2;

    const contest = partyAContest1;
    assert(contest.type === 'candidate');
    const reversedCandidates = contest.candidates.toReversed();

    const mockOrderings: CandidateOrdering[] = [
      {
        orderedCandidatesByContest: { [contest.id]: [...contest.candidates] },
        precinctsOrSplits: [{ precinctId: precinct1.id }],
      },
      {
        orderedCandidatesByContest: { [contest.id]: reversedCandidates },
        precinctsOrSplits: [{ precinctId: precinct2.id }],
      },
    ];

    test('adds nonpartisan styles', () => {
      mockGetAllPossibleCandidateOrderings.mockReturnValue(mockOrderings);

      const { ballotStyles } = generateBallotStyles({
        ballotLanguageConfigs: [{ languages }],
        contests: [partyAContest1, ballotMeasure],
        election: closedPrimaryConfig({ withNonPartisanBallots: true }),
        parties: [partyA, partyB],
        precincts: [precinct1, precinct2],
        ballotTemplateId: 'NhBallot',
        electionId: 'test-election',
      });

      const NON_PARTISAN = NON_PARTISAN_BALLOT_PARTY;
      expect(NON_PARTISAN.id).toBeUndefined();

      expectStylesEqual(ballotStyles, [
        [1, 1, partyA, [district1], [precinct1]],
        [1, 1, NON_PARTISAN, [district1], [precinct1]],

        [1, 2, partyA, [district1], [precinct2]],
        [1, 2, NON_PARTISAN, [district1], [precinct2]],
      ]);
    });

    test('omits nonpartisan styles when no nonpartisan contests exist', () => {
      mockGetAllPossibleCandidateOrderings.mockReturnValue(mockOrderings);

      const { ballotStyles } = generateBallotStyles({
        ballotLanguageConfigs: [{ languages }],
        contests: [partyAContest1],
        election: closedPrimaryConfig({ withNonPartisanBallots: true }),
        parties: [partyA, partyB],
        precincts: [precinct1, precinct2],
        ballotTemplateId: 'NhBallot',
        electionId: 'test-election',
      });

      expectStylesEqual(ballotStyles, [
        [1, 1, partyA, [district1], [precinct1]],
        [1, 2, partyA, [district1], [precinct2]],
      ]);
    });
  });

  test('primary election, split precincts, no rotation', () => {
    const ballotLanguageConfigs = [
      { languages: [ENGLISH] },
      { languages: [ENGLISH, SPANISH] },
    ];
    const { ballotStyles, candidateOrderings } = generateBallotStyles({
      ballotLanguageConfigs,
      contests: [
        partyAContest1,
        partyAContest2,
        partyBContest1,
        partyBContest2,
      ],
      election: closedPrimaryConfig({ withNonPartisanBallots: false }),
      parties: [partyA, partyB, partyC],
      precincts: [
        precinct1District1,
        precinct3District1And2,
        precinct4NoDistricts,
        precinct5NoContests,
      ],
      ballotTemplateId: 'VxDefaultBallot',
      electionId: 'test-election',
    });

    const expectedBallotStyles: BallotStyle[] = [
      ...ballotLanguageConfigs.map<BallotStyle>(({ languages }) => ({
        id: generateBallotStyleId({
          ballotStyleIndex: 1,
          languages,
          party: partyA,
        }),
        groupId: generateBallotStyleGroupId({
          ballotStyleIndex: 1,
          party: partyA,
        }),
        districts: [district1.id],
        languages,
        partyId: partyA.id,
        precincts: [precinct1District1.id, precinct3District1And2.id],
        orderedCandidatesByContest: {
          [partyAContest1.id]: [
            { id: 'candidate-1' },
            { id: 'candidate-2' },
            { id: 'candidate-3' },
          ],
          [partyBContest1.id]: [
            { id: 'candidate-1' },
            { id: 'candidate-2' },
            { id: 'candidate-3' },
          ],
        },
      })),
      ...ballotLanguageConfigs.map<BallotStyle>(({ languages }) => ({
        id: generateBallotStyleId({
          ballotStyleIndex: 1,
          languages,
          party: partyB,
        }),
        groupId: generateBallotStyleGroupId({
          ballotStyleIndex: 1,
          party: partyB,
        }),
        districts: [district1.id],
        languages,
        partyId: partyB.id,
        precincts: [precinct1District1.id, precinct3District1And2.id],
        orderedCandidatesByContest: {
          [partyAContest1.id]: [
            { id: 'candidate-1' },
            { id: 'candidate-2' },
            { id: 'candidate-3' },
          ],
          [partyBContest1.id]: [
            { id: 'candidate-1' },
            { id: 'candidate-2' },
            { id: 'candidate-3' },
          ],
        },
      })),
      ...ballotLanguageConfigs.map<BallotStyle>(({ languages }) => ({
        id: generateBallotStyleId({
          ballotStyleIndex: 2,
          languages,
          party: partyA,
        }),
        groupId: generateBallotStyleGroupId({
          ballotStyleIndex: 2,
          party: partyA,
        }),
        districts: [district1.id, district2.id],
        languages,
        partyId: partyA.id,
        precincts: [precinct3District1And2.id],
        orderedCandidatesByContest: {
          [partyAContest1.id]: [
            { id: 'candidate-1' },
            { id: 'candidate-2' },
            { id: 'candidate-3' },
          ],
          [partyAContest2.id]: [
            { id: 'candidate-1' },
            { id: 'candidate-2' },
            { id: 'candidate-3' },
          ],
          [partyBContest1.id]: [
            { id: 'candidate-1' },
            { id: 'candidate-2' },
            { id: 'candidate-3' },
          ],
          [partyBContest2.id]: [
            { id: 'candidate-1' },
            { id: 'candidate-2' },
            { id: 'candidate-3' },
          ],
        },
      })),
      ...ballotLanguageConfigs.map<BallotStyle>(({ languages }) => ({
        id: generateBallotStyleId({
          ballotStyleIndex: 2,
          languages,
          party: partyB,
        }),
        groupId: generateBallotStyleGroupId({
          ballotStyleIndex: 2,
          party: partyB,
        }),
        districts: [district1.id, district2.id],
        languages,
        partyId: partyB.id,
        precincts: [precinct3District1And2.id],
        orderedCandidatesByContest: {
          [partyAContest1.id]: [
            { id: 'candidate-1' },
            { id: 'candidate-2' },
            { id: 'candidate-3' },
          ],
          [partyAContest2.id]: [
            { id: 'candidate-1' },
            { id: 'candidate-2' },
            { id: 'candidate-3' },
          ],
          [partyBContest1.id]: [
            { id: 'candidate-1' },
            { id: 'candidate-2' },
            { id: 'candidate-3' },
          ],
          [partyBContest2.id]: [
            { id: 'candidate-1' },
            { id: 'candidate-2' },
            { id: 'candidate-3' },
          ],
        },
      })),
    ];

    expect(ballotStyles).toEqual(
      expectedBallotStyles.map<BallotStyle>((bs) => ({
        ...bs,
        orderedCandidatesByContest: undefined,
      }))
    );

    for (const bs of expectedBallotStyles) {
      expect(candidateOrderings.get(bs.groupId)).toEqual(
        bs.orderedCandidatesByContest
      );
    }
  });

  test('primary election, split precincts, rotation by precinct', () => {
    const ballotLanguageConfigs = [
      { languages: [ENGLISH] },
      { languages: [ENGLISH, SPANISH] },
    ];
    mockGetAllPossibleCandidateOrderings.mockImplementation((_, params) =>
      ballotRotation.getCandidateOrderingByPrecinctAlphabetical(params)
    );
    const { ballotStyles, candidateOrderings } = generateBallotStyles({
      ballotLanguageConfigs,
      contests: [
        partyAContest1,
        partyAContest2,
        partyBContest1,
        partyBContest2,
      ],
      election: closedPrimaryConfig({ withNonPartisanBallots: false }),
      parties: [partyA, partyB, partyC],
      precincts: [
        precinct1District1,
        precinct3District1And2,
        precinct4NoDistricts,
        precinct5NoContests,
      ],
      ballotTemplateId: 'VxDefaultBallot',
      electionId: 'test-election',
    });

    const expectedBallotStyles: BallotStyle[] = [
      ...ballotLanguageConfigs.map<BallotStyle>(({ languages }) => ({
        id: generateBallotStyleId({
          ballotStyleIndex: 1,
          rotationIndex: 1,
          languages,
          party: partyA,
        }),
        groupId: generateBallotStyleGroupId({
          ballotStyleIndex: 1,
          rotationIndex: 1,
          party: partyA,
        }),
        districts: [district1.id],
        languages,
        partyId: partyA.id,
        precincts: [precinct1District1.id],
        orderedCandidatesByContest: {
          [partyAContest1.id]: [
            { id: 'candidate-1' },
            { id: 'candidate-2' },
            { id: 'candidate-3' },
          ],
          [partyBContest1.id]: [
            { id: 'candidate-1' },
            { id: 'candidate-2' },
            { id: 'candidate-3' },
          ],
        },
      })),
      ...ballotLanguageConfigs.map<BallotStyle>(({ languages }) => ({
        id: generateBallotStyleId({
          ballotStyleIndex: 1,
          rotationIndex: 1,
          languages,
          party: partyB,
        }),
        groupId: generateBallotStyleGroupId({
          ballotStyleIndex: 1,
          rotationIndex: 1,
          party: partyB,
        }),
        districts: [district1.id],
        languages,
        partyId: partyB.id,
        precincts: [precinct1District1.id],
        orderedCandidatesByContest: {
          [partyAContest1.id]: [
            { id: 'candidate-1' },
            { id: 'candidate-2' },
            { id: 'candidate-3' },
          ],
          [partyBContest1.id]: [
            { id: 'candidate-1' },
            { id: 'candidate-2' },
            { id: 'candidate-3' },
          ],
        },
      })),
      ...ballotLanguageConfigs.map<BallotStyle>(({ languages }) => ({
        id: generateBallotStyleId({
          ballotStyleIndex: 1,
          rotationIndex: 2,
          languages,
          party: partyA,
        }),
        groupId: generateBallotStyleGroupId({
          ballotStyleIndex: 1,
          rotationIndex: 2,
          party: partyA,
        }),
        districts: [district1.id],
        languages,
        partyId: partyA.id,
        precincts: [precinct3District1And2.id],
        orderedCandidatesByContest: {
          [partyAContest1.id]: [
            { id: 'candidate-3' },
            { id: 'candidate-1' },
            { id: 'candidate-2' },
          ],
          [partyBContest1.id]: [
            { id: 'candidate-3' },
            { id: 'candidate-1' },
            { id: 'candidate-2' },
          ],
        },
      })),
      ...ballotLanguageConfigs.map<BallotStyle>(({ languages }) => ({
        id: generateBallotStyleId({
          ballotStyleIndex: 1,
          rotationIndex: 2,
          languages,
          party: partyB,
        }),
        groupId: generateBallotStyleGroupId({
          ballotStyleIndex: 1,
          rotationIndex: 2,
          party: partyB,
        }),
        districts: [district1.id],
        languages,
        partyId: partyB.id,
        precincts: [precinct3District1And2.id],
        orderedCandidatesByContest: {
          [partyAContest1.id]: [
            { id: 'candidate-3' },
            { id: 'candidate-1' },
            { id: 'candidate-2' },
          ],
          [partyBContest1.id]: [
            { id: 'candidate-3' },
            { id: 'candidate-1' },
            { id: 'candidate-2' },
          ],
        },
      })),
      ...ballotLanguageConfigs.map<BallotStyle>(({ languages }) => ({
        id: generateBallotStyleId({
          ballotStyleIndex: 2,
          languages,
          party: partyA,
        }),
        groupId: generateBallotStyleGroupId({
          ballotStyleIndex: 2,
          party: partyA,
        }),
        districts: [district1.id, district2.id],
        languages,
        partyId: partyA.id,
        precincts: [precinct3District1And2.id],
        orderedCandidatesByContest: {
          [partyAContest1.id]: [
            { id: 'candidate-3' },
            { id: 'candidate-1' },
            { id: 'candidate-2' },
          ],
          [partyAContest2.id]: [
            { id: 'candidate-3' },
            { id: 'candidate-1' },
            { id: 'candidate-2' },
          ],
          [partyBContest1.id]: [
            { id: 'candidate-3' },
            { id: 'candidate-1' },
            { id: 'candidate-2' },
          ],
          [partyBContest2.id]: [
            { id: 'candidate-3' },
            { id: 'candidate-1' },
            { id: 'candidate-2' },
          ],
        },
      })),
      ...ballotLanguageConfigs.map<BallotStyle>(({ languages }) => ({
        id: generateBallotStyleId({
          ballotStyleIndex: 2,
          languages,
          party: partyB,
        }),
        groupId: generateBallotStyleGroupId({
          ballotStyleIndex: 2,
          party: partyB,
        }),
        districts: [district1.id, district2.id],
        languages,
        partyId: partyB.id,
        precincts: [precinct3District1And2.id],
        orderedCandidatesByContest: {
          [partyAContest1.id]: [
            { id: 'candidate-3' },
            { id: 'candidate-1' },
            { id: 'candidate-2' },
          ],
          [partyAContest2.id]: [
            { id: 'candidate-3' },
            { id: 'candidate-1' },
            { id: 'candidate-2' },
          ],
          [partyBContest1.id]: [
            { id: 'candidate-3' },
            { id: 'candidate-1' },
            { id: 'candidate-2' },
          ],
          [partyBContest2.id]: [
            { id: 'candidate-3' },
            { id: 'candidate-1' },
            { id: 'candidate-2' },
          ],
        },
      })),
    ];

    expect(ballotStyles).toEqual(
      expectedBallotStyles.map<BallotStyle>((bs) => ({
        ...bs,
        orderedCandidatesByContest: undefined,
      }))
    );

    for (const bs of expectedBallotStyles) {
      expect(candidateOrderings.get(bs.groupId)).toEqual(
        bs.orderedCandidatesByContest
      );
    }
  });

  test('precincts with the same district IDs in different orders', () => {
    const precinct1: Precinct = {
      id: 'precinct-1',
      name: 'Precinct 1',
      districtIds: [district1.id, district2.id],
    };
    const precinct2: Precinct = {
      id: 'precinct-2',
      name: 'Precinct 2',
      districtIds: [district2.id, district1.id],
    };
    const precinct3: Precinct = {
      id: 'precinct-3',
      name: 'Precinct 3',
      splits: [
        {
          id: 'precinct-3-split-1',
          name: 'Precinct 3 - Split 1',
          districtIds: [district1.id, district2.id],
        },
        {
          id: 'precinct-3-split-3',
          name: 'Precinct 3 - Split 3',
          districtIds: [district1.id],
        },
      ],
    };
    const precinct4: Precinct = {
      id: 'precinct-4',
      name: 'Precinct 4',
      districtIds: [district1.id],
    };

    const ballotLanguageConfigs = [{ languages: [ENGLISH] }];
    const { ballotStyles } = generateBallotStyles({
      ballotLanguageConfigs,
      contests: [generalContest1, generalContest2],
      election: GENERAL_ELECTION_CONFIG,
      parties: [],
      precincts: [precinct1, precinct2, precinct3, precinct4],
      ballotTemplateId: 'VxDefaultBallot',
      electionId: 'test-election',
    });
    expect(ballotStyles.length).toEqual(2);
    expect(ballotStyles[0]!.districts).toEqual([district1.id, district2.id]);
    expect(ballotStyles[0]!.precincts).toEqual([
      precinct1.id,
      precinct2.id,
      precinct3.id,
    ]);
    expect(
      ballotStyleHasPrecinctOrSplit(ballotStyles[0]!, {
        precinct: precinct3,
        split: precinct3.splits[0]!,
      })
    ).toEqual(true);
    expect(ballotStyles[1]!.districts).toEqual([district1.id]);
    expect(ballotStyles[1]!.precincts).toEqual([precinct3.id, precinct4.id]);
    expect(
      ballotStyleHasPrecinctOrSplit(ballotStyles[1]!, {
        precinct: precinct3,
        split: precinct3.splits[1]!,
      })
    ).toEqual(true);
  });
});

describe('makeElectionTypeConfig()', () => {
  test('general elections - ignores feature params', () => {
    for (const spec of [
      { combined: false, nonPartisan: false },
      { combined: true, nonPartisan: false },
      { combined: true, nonPartisan: true },
    ]) {
      expect(
        makeElectionTypeConfig({
          election: { type: 'general' },
          isCombinedPrimary: spec.combined,
          withNonPartisanPrimaryBallots: spec.nonPartisan,
        })
      ).toEqual(GENERAL_ELECTION_CONFIG);
    }
  });

  test('combined primaries - ignores nonpartisan feature param', () => {
    for (const nonPartisan of [false, true]) {
      expect(
        makeElectionTypeConfig({
          election: { type: 'primary' },
          isCombinedPrimary: true,
          withNonPartisanPrimaryBallots: nonPartisan,
        })
      ).toEqual(COMBINED_PRIMARY_CONFIG);
    }
  });

  test('closed primaries', () => {
    for (const nonPartisan of [false, true]) {
      expect(
        makeElectionTypeConfig({
          election: { type: 'primary' },
          isCombinedPrimary: false,
          withNonPartisanPrimaryBallots: nonPartisan,
        })
      ).toEqual(closedPrimaryConfig({ withNonPartisanBallots: nonPartisan }));
    }
  });
});

describe('primaryTypeFromElectionConfig()', () => {
  test('general elections - returns undefined', () => {
    expect(
      primaryTypeFromElectionConfig(GENERAL_ELECTION_CONFIG)
    ).toBeUndefined();
  });

  test('combined primaries - returns "combined"', () => {
    expect(
      primaryTypeFromElectionConfig(COMBINED_PRIMARY_CONFIG)
    ).toEqual<PrimaryElectionType>('combined');
  });

  test('closed primaries - returns "closed"', () => {
    for (const nonPartisan of [false, true]) {
      const config = closedPrimaryConfig({
        withNonPartisanBallots: nonPartisan,
      });
      expect(
        primaryTypeFromElectionConfig(config)
      ).toEqual<PrimaryElectionType>('closed');
    }
  });
});

function isCandidateContest(c: Contest) {
  return c.type === 'candidate';
}
