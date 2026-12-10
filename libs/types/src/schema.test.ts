import { expect, test } from 'vitest';
import { assert, assertDefined, err } from '@votingworks/basics';
import { election as electionGeneral, electionData } from '../test/election.ts';
import * as t from './index.ts';
import { safeParse, safeParseJson, unsafeParse } from './generic.ts';
import { issueMessages, issuePaths } from '../test/zod_issues.ts';

test('parsing fails on an empty object', () => {
  t.safeParseVxfElection({}).unsafeUnwrapErr();
});

test('parsing JSON.parses a string', () => {
  expect(t.safeParseElection(electionData).unsafeUnwrap()).toEqual(
    electionGeneral
  );
});

test('parsing invalid JSON', () => {
  expect(t.safeParseElection('{')).toEqual(err(expect.anything()));
});

test('parsing JSON without a schema', () => {
  expect(safeParseJson('{}').unsafeUnwrap()).toEqual({});
});

test('parsing gives specific errors for nested objects', () => {
  const error = t
    .safeParseVxfElection({
      ...electionGeneral,
      contests: [
        ...electionGeneral.contests.slice(1),
        {
          ...electionGeneral.contests[0]!,
          // give title a type it shouldn't have
          title: 42,
        },
      ],
    })
    .unsafeUnwrapErr();
  expect(issuePaths(error)).toEqual([['contests', 1]]);
  const [issue] = error.issues;
  assert(issue?.code === 'invalid_union');
  expect(issue.errors.flat()).toContainEqual(
    expect.objectContaining({ path: ['title'], expected: 'string' })
  );
});

test('ensures election date is YYYY-MM-DD', () => {
  const error = t
    .safeParseVxfElection({ ...electionGeneral, date: 'not ISO' })
    .unsafeUnwrapErr();
  expect(issuePaths(error)).toEqual([['date']]);
  expect(error.message).toContain('Date must be in the format YYYY-MM-DD');
});

test('parsing a valid election object succeeds', () => {
  const parsed = t.safeParseVxfElection(electionGeneral).unsafeUnwrap();

  // This check is here to prove TS inferred that `parsed` is an `Election`.
  expect(parsed.title).toEqual(electionGeneral.title);

  // Check the whole thing
  expect(parsed).toEqual(electionGeneral);
});

test('parsing a valid election', () => {
  expect(t.safeParseVxfElection(electionGeneral).unsafeUnwrap()).toEqual(
    electionGeneral
  );
});

test('contest IDs cannot start with an underscore', () => {
  expect(
    issueMessages(
      safeParse(t.CandidateContestSchema, {
        ...electionGeneral.contests[0]!,
        id: '_president',
      }).unsafeUnwrapErr()
    )
  ).toEqual([
    { path: ['id'], message: 'IDs may not start with an underscore' },
  ]);
});

test('allows valid adjudication reasons', () => {
  t.safeParseVxfElection({
    ...electionGeneral,
    adjudicationReasons: [],
  }).unsafeUnwrap();

  t.safeParseVxfElection({
    ...electionGeneral,
    adjudicationReasons: [t.AdjudicationReason.MarginalMark],
  }).unsafeUnwrap();
});

test('supports ballot layout paper size', () => {
  expect(
    issuePaths(
      t
        .safeParseVxfElection({
          ...electionGeneral,
          ballotLayout: {
            paperSize: 'A4',
            metadataEncoding: 'qr-code',
          },
        })
        .unsafeUnwrapErr()
    )
  ).toEqual([['ballotLayout', 'paperSize']]);

  expect(
    issuePaths(
      t
        .safeParseVxfElection({
          ...electionGeneral,
          ballotLayout: 'letter',
        })
        .unsafeUnwrapErr()
    )
  ).toEqual([['ballotLayout']]);
});

test('parsing validates district references', () => {
  expect(
    issueMessages(
      t
        .safeParseVxfElection({
          ...electionGeneral,
          districts: [{ id: 'DIS', name: 'DIS' }],
        })
        .unsafeUnwrapErr()
    )
  ).toEqual([
    {
      path: ['contests', 0, 'districtId'],
      message:
        "Contest 'CC' has district 'D', but no such district is defined. Districts defined: [DIS].",
    },
    {
      path: ['contests', 1, 'districtId'],
      message:
        "Contest 'YNC' has district 'D', but no such district is defined. Districts defined: [DIS].",
    },
    {
      path: ['precincts', 0, 'districtIds', 0],
      message:
        "Precinct 'P' has district 'D', but no such district is defined.",
    },
    {
      path: ['ballotStyles', 0, 'districts', 0],
      message:
        "Ballot style '1' has district 'D', but no such district is defined. Districts defined: [DIS].",
    },
  ]);
});

test('parsing validates contest district references', () => {
  const [contest, ...restContests] = electionGeneral.contests;
  const result = t.safeParseVxfElection({
    ...electionGeneral,
    contests: [
      { ...assertDefined(contest), districtId: 'not-a-real-district' },
      ...restContests,
    ],
  });
  expect(result.unsafeUnwrapErr().message).toContain(
    `Contest '${assertDefined(contest).id}' has district 'not-a-real-district', but no such district is defined.`
  );
});

test('parsing validates precinct references', () => {
  expect(
    issueMessages(
      t
        .safeParseVxfElection({
          ...electionGeneral,
          precincts: [{ id: 'PRE', name: 'PRE', districtIds: ['DIS'] }],
        })
        .unsafeUnwrapErr()
    )
  ).toEqual([
    {
      path: ['precincts', 0, 'districtIds', 0],
      message:
        "Precinct 'PRE' has district 'DIS', but no such district is defined.",
    },
    {
      path: ['ballotStyles', 0, 'precincts', 0],
      message:
        "Ballot style '1' has precinct 'P', but no such precinct is defined. Precincts defined: [PRE].",
    },
    {
      path: ['pollingPlaces', 0, 'precincts', 'P'],
      message:
        "Polling place 'polling-place-1' has precinct 'P', but no such precinct is defined.",
    },
  ]);
});

test('parsing validates precinct and split district references', () => {
  function electionWithExtraPrecincts(precincts: unknown[]): unknown {
    return {
      ...electionGeneral,
      precincts: [...electionGeneral.precincts, ...precincts],
    };
  }

  t.safeParseVxfElection(
    electionWithExtraPrecincts([
      { id: 'P2', name: 'PRECINCT 2', districtIds: ['D'] },
      {
        id: 'P3',
        name: 'PRECINCT 3',
        splits: [{ id: 'S1', name: 'Split 1', districtIds: ['D'] }],
      },
    ])
  ).unsafeUnwrap();

  expect(
    t
      .safeParseVxfElection(
        electionWithExtraPrecincts([
          { id: 'P2', name: 'PRECINCT 2', districtIds: ['D', 'X'] },
          {
            id: 'P3',
            name: 'PRECINCT 3',
            splits: [
              { id: 'S1', name: 'Split 1', districtIds: ['D'] },
              { id: 'S2', name: 'Split 2', districtIds: ['Y'] },
            ],
          },
        ])
      )
      .unsafeUnwrapErr().issues
  ).toEqual([
    expect.objectContaining({
      path: ['precincts', 1, 'districtIds', 1],
      message:
        "Precinct 'P2' has district 'X', but no such district is defined.",
    }),
    expect.objectContaining({
      path: ['precincts', 2, 'splits', 1, 'districtIds', 0],
      message:
        "Split 'S2' of precinct 'P3' has district 'Y', but no such district is defined.",
    }),
  ]);
});

test('parsing validates that ballot style districts match precinct districts', () => {
  const districts = [
    { id: 'D', name: 'District' },
    { id: 'D2', name: 'District 2' },
  ];

  function electionWithDistricts(
    ballotStyleDistricts: string[],
    precinctDistrictIds: string[]
  ): unknown {
    return {
      ...electionGeneral,
      districts,
      ballotStyles: [
        {
          ...electionGeneral.ballotStyles[0]!,
          districts: ballotStyleDistricts,
        },
      ],
      precincts: [
        { ...electionGeneral.precincts[0]!, districtIds: precinctDistrictIds },
      ],
    };
  }

  for (const [ballotStyleDistricts, precinctDistrictIds] of [
    [['D'], ['D', 'D2']],
    [['D', 'D2'], ['D']],
    [['D2'], ['D']],
    [[], ['D']],
  ] as const) {
    const error = t
      .safeParseVxfElection(
        electionWithDistricts(
          [...ballotStyleDistricts],
          [...precinctDistrictIds]
        )
      )
      .unsafeUnwrapErr();
    expect(error.issues).toEqual([
      expect.objectContaining({
        path: ['ballotStyles', 0, 'precincts', 0],
        message:
          "Ballot style '1' districts do not match the districts of precinct 'P'.",
      }),
    ]);
  }

  // The mismatched precinct's index is reported
  const multiPrecinctError = t
    .safeParseVxfElection({
      ...electionGeneral,
      districts,
      ballotStyles: [
        { ...electionGeneral.ballotStyles[0]!, precincts: ['P', 'P2'] },
      ],
      precincts: [
        ...electionGeneral.precincts,
        { id: 'P2', name: 'PRECINCT 2', districtIds: ['D2'] },
      ],
    })
    .unsafeUnwrapErr();
  expect(multiPrecinctError.issues).toEqual([
    expect.objectContaining({
      path: ['ballotStyles', 0, 'precincts', 1],
      message:
        "Ballot style '1' districts do not match the districts of precinct 'P2'.",
    }),
  ]);

  // Matching districts in a different order pass
  t.safeParseVxfElection(
    electionWithDistricts(['D2', 'D'], ['D', 'D2'])
  ).unsafeUnwrap();
  t.safeParseVxfElection(
    electionWithDistricts(['D', 'D2'], ['D2', 'D'])
  ).unsafeUnwrap();

  // A precinct not assigned to any ballot style is not checked
  t.safeParseVxfElection({
    ...electionGeneral,
    districts,
    precincts: [
      ...electionGeneral.precincts,
      { id: 'P2', name: 'PRECINCT 2', districtIds: ['D2'] },
    ],
  }).unsafeUnwrap();
});

test('parsing validates that ballot style districts match a precinct split', () => {
  function electionWithSplits(ballotStyleDistricts: string[]): unknown {
    return {
      ...electionGeneral,
      districts: [
        { id: 'D', name: 'DISTRICT' },
        { id: 'D2', name: 'DISTRICT 2' },
      ],
      ballotStyles: [
        {
          ...electionGeneral.ballotStyles[0]!,
          districts: ballotStyleDistricts,
        },
      ],
      precincts: [
        {
          id: 'P',
          name: 'PRECINCT',
          splits: [
            { id: 'S1', name: 'Split 1', districtIds: ['D'] },
            { id: 'S2', name: 'Split 2', districtIds: ['D2'] },
          ],
        },
      ],
    };
  }

  // Matching one of the precinct's splits passes
  t.safeParseVxfElection(electionWithSplits(['D'])).unsafeUnwrap();
  t.safeParseVxfElection(electionWithSplits(['D2'])).unsafeUnwrap();

  // Matching no split fails
  const error = t
    .safeParseVxfElection(electionWithSplits(['D', 'D2']))
    .unsafeUnwrapErr();
  expect(error.issues).toEqual([
    expect.objectContaining({
      path: ['ballotStyles', 0, 'precincts', 0],
      message:
        "Ballot style '1' districts do not match the districts of any split of precinct 'P'.",
    }),
  ]);
});

test('parsing validates polling place precinct and split references', () => {
  function electionWithPollingPlacePrecincts(
    precincts: Record<string, t.PollingPlacePrecinct>
  ): unknown {
    return {
      ...electionGeneral,
      districts: [
        { id: 'D', name: 'DISTRICT' },
        { id: 'D2', name: 'DISTRICT 2' },
      ],
      ballotStyles: [
        {
          ...electionGeneral.ballotStyles[0]!,
          districts: ['D'],
          precincts: ['P', 'P2'],
        },
      ],
      precincts: [
        {
          id: 'P',
          name: 'PRECINCT',
          splits: [
            { id: 'S1', name: 'Split 1', districtIds: ['D'] },
            { id: 'S2', name: 'Split 2', districtIds: ['D2'] },
          ],
        },
        { id: 'P2', name: 'PRECINCT 2', districtIds: ['D'] },
      ],
      pollingPlaces: [
        {
          id: 'polling-place-1',
          name: 'Polling Place',
          precincts,
          type: 'election_day',
        },
      ],
    };
  }

  t.safeParseVxfElection(
    electionWithPollingPlacePrecincts({
      P: { type: 'partial', splitIds: ['S2'] },
      P2: { type: 'whole' },
    })
  ).unsafeUnwrap();

  expect(
    t
      .safeParseVxfElection(
        electionWithPollingPlacePrecincts({
          P: { type: 'partial', splitIds: ['S1', 'S3'] },
          P2: { type: 'partial', splitIds: ['S1'] },
          P3: { type: 'whole' },
        })
      )
      .unsafeUnwrapErr().issues
  ).toEqual([
    expect.objectContaining({
      path: ['pollingPlaces', 0, 'precincts', 'P', 'splitIds', 1],
      message:
        "Polling place 'polling-place-1' has split 'S3' of precinct 'P', but no such split is defined.",
    }),
    expect.objectContaining({
      path: ['pollingPlaces', 0, 'precincts', 'P2'],
      message:
        "Polling place 'polling-place-1' partially covers precinct 'P2', but the precinct has no splits.",
    }),
    expect.objectContaining({
      path: ['pollingPlaces', 0, 'precincts', 'P3'],
      message:
        "Polling place 'polling-place-1' has precinct 'P3', but no such precinct is defined.",
    }),
  ]);
});

test('parsing validates contest party references', () => {
  const contest = electionGeneral.contests.find(
    ({ id }) => id === 'CC'
  ) as t.CandidateContest;
  const remainingContests = electionGeneral.contests.filter(
    (c) => contest !== c
  );

  expect(
    issueMessages(
      t
        .safeParseVxfElection({
          ...electionGeneral,
          contests: [
            {
              ...contest,
              partyId: 'not-a-party',
            },

            ...remainingContests,
          ],
        })
        .unsafeUnwrapErr()
    )
  ).toEqual([
    {
      path: ['contests', 0, 'partyId'],
      message:
        "Contest 'CC' has party 'not-a-party', but no such party is defined. Parties defined: [PARTY].",
    },
  ]);
});

test('parsing validates straight-party contest party references', () => {
  function electionWithStraightPartyOptions(optionIds: string[]): unknown {
    return {
      ...electionGeneral,
      contests: [
        ...electionGeneral.contests,
        {
          id: 'SP',
          type: 'straight-party',
          title: 'Straight Party',
          districtId: 'D',
          optionIds,
        },
      ],
    };
  }

  t.safeParseVxfElection(
    electionWithStraightPartyOptions(['PARTY'])
  ).unsafeUnwrap();

  expect(
    t
      .safeParseVxfElection(electionWithStraightPartyOptions(['PARTY', 'NOPE']))
      .unsafeUnwrapErr().issues
  ).toEqual([
    expect.objectContaining({
      path: ['contests', 2, 'optionIds', 1],
      message:
        "Straight-party contest 'SP' has party 'NOPE', but no such party is defined. Parties defined: [PARTY].",
    }),
  ]);
});

test('parsing validates candidate party references', () => {
  const contest = electionGeneral.contests.find(
    ({ id }) => id === 'CC'
  ) as t.CandidateContest;
  const remainingContests = electionGeneral.contests.filter(
    (c) => contest !== c
  );

  expect(
    issueMessages(
      t
        .safeParseVxfElection({
          ...electionGeneral,
          contests: [
            {
              ...contest,
              candidates: [
                ...contest.candidates.slice(1),
                {
                  ...contest.candidates[0]!,
                  partyIds: ['not-a-party'],
                },
              ],
            },

            ...remainingContests,
          ],
        })
        .unsafeUnwrapErr()
    )
  ).toEqual([
    {
      path: ['contests', 0, 'candidates', 0, 'partyIds', 0],
      message:
        "Candidate 'C' in contest 'CC' has party 'not-a-party', but no such party is defined. Parties defined: [PARTY].",
    },
  ]);
});

test('validates uniqueness of district ids', () => {
  expect(
    issueMessages(
      t
        .safeParseVxfElection({
          ...electionGeneral,
          districts: [
            ...electionGeneral.districts,
            ...electionGeneral.districts,
          ],
        })
        .unsafeUnwrapErr()
    )
  ).toEqual([
    { path: ['districts', 1, 'id'], message: "Duplicate district 'D' found." },
  ]);
});

test('validates uniqueness of ballot style ids', () => {
  expect(
    issueMessages(
      safeParse(t.BallotStylesSchema, [
        ...electionGeneral.ballotStyles,
        ...electionGeneral.ballotStyles,
      ]).unsafeUnwrapErr()
    )
  ).toEqual([
    { path: [1, 'id'], message: "Duplicate ballot style '1' found." },
  ]);
});

test('validates uniqueness of precinct ids', () => {
  expect(
    issueMessages(
      t
        .safeParseVxfElection({
          ...electionGeneral,
          precincts: [
            ...electionGeneral.precincts,
            ...electionGeneral.precincts,
          ],
        })
        .unsafeUnwrapErr()
    )
  ).toEqual([
    { path: ['precincts', 1, 'id'], message: "Duplicate precinct 'P' found." },
  ]);
});

test('validates uniqueness of contest ids', () => {
  expect(
    issueMessages(
      t
        .safeParseVxfElection({
          ...electionGeneral,
          contests: [...electionGeneral.contests, ...electionGeneral.contests],
        })
        .unsafeUnwrapErr()
    )
  ).toEqual([
    { path: ['contests', 2, 'id'], message: "Duplicate contest 'CC' found." },
    { path: ['contests', 3, 'id'], message: "Duplicate contest 'YNC' found." },
    {
      path: ['contests', 2, 'options', 'id'],
      message: "Duplicate yes/no contest option 'YNC-option-yes' found.",
    },
    {
      path: ['contests', 3, 'options', 'id'],
      message: "Duplicate yes/no contest option 'YNC-option-no' found.",
    },
  ]);
});

test('validates uniqueness of party ids', () => {
  expect(
    issueMessages(
      t
        .safeParseVxfElection({
          ...electionGeneral,
          parties: [...electionGeneral.parties, ...electionGeneral.parties],
        })
        .unsafeUnwrapErr()
    )
  ).toEqual([
    { path: ['parties', 1, 'id'], message: "Duplicate party 'PARTY' found." },
  ]);
});

test('validates uniqueness of candidate ids within a contest', () => {
  const contest = electionGeneral.contests[0] as t.CandidateContest;

  expect(
    issueMessages(
      safeParse(t.CandidateContestSchema, {
        ...contest,
        candidates: [...contest.candidates, ...contest.candidates],
      }).unsafeUnwrapErr()
    )
  ).toEqual([
    {
      path: ['candidates', 1, 'id'],
      message: "Duplicate candidate 'C' found.",
    },
  ]);
});

test('validates uniqueness of candidate ids across contests', () => {
  const contest = electionGeneral.contests[0] as t.CandidateContest;
  function electionWithSecondContestCandidates(
    candidates: t.Candidate[]
  ): unknown {
    return {
      ...electionGeneral,
      contests: [contest, { ...contest, id: 'CC2', candidates }],
    };
  }

  t.safeParseVxfElection(
    electionWithSecondContestCandidates([{ id: 'C2', name: 'C2' }])
  ).unsafeUnwrap();

  expect(
    t
      .safeParseVxfElection(
        electionWithSecondContestCandidates([
          { id: 'C2', name: 'C2' },
          { id: 'C', name: 'C' },
        ])
      )
      .unsafeUnwrapErr().issues
  ).toEqual([
    expect.objectContaining({
      path: ['contests', 1, 'candidates', 1, 'id'],
      message:
        "Candidate 'C' in contest 'CC2' is also in contest 'CC'. Candidate IDs must be unique across contests.",
    }),
  ]);
});

test('validates uniqueness of precinct split ids', () => {
  function electionWithSecondPrecinctSplitIds(splitIds: string[]): unknown {
    return {
      ...electionGeneral,
      precincts: [
        {
          id: 'P',
          name: 'PRECINCT',
          splits: [
            { id: 'S1', name: 'Split 1', districtIds: ['D'] },
            { id: 'S2', name: 'Split 2', districtIds: ['D'] },
          ],
        },
        {
          id: 'P2',
          name: 'PRECINCT 2',
          splits: splitIds.map((id) => ({
            id,
            name: id,
            districtIds: ['D'],
          })),
        },
      ],
    };
  }

  t.safeParseVxfElection(
    electionWithSecondPrecinctSplitIds(['S3', 'S4'])
  ).unsafeUnwrap();

  expect(
    t
      .safeParseVxfElection(
        electionWithSecondPrecinctSplitIds(['S3', 'S2', 'S3'])
      )
      .unsafeUnwrapErr().issues
  ).toEqual([
    expect.objectContaining({
      path: ['precincts', 1, 'splits', 1, 'id'],
      message:
        "Split 'S2' in precinct 'P2' is also in precinct 'P'. Split IDs must be unique across precincts.",
    }),
    expect.objectContaining({
      path: ['precincts', 1, 'splits', 2, 'id'],
      message: "Duplicate split 'S3' found in precinct 'P2'.",
    }),
  ]);
});

test('safeParseElection error result', () => {
  expect(t.safeParseElection('').err()).toBeDefined();
});

test('write-in candidates may not be listed in a contest', () => {
  for (const allowWriteIns of [true, false]) {
    const candidateContest: t.CandidateContest = {
      id: 'CC',
      type: 'candidate',
      title: 'CC',
      districtId: unsafeParse(t.DistrictIdSchema, 'D'),
      allowWriteIns,
      seats: 1,
      candidates: [
        { id: 'C', name: 'C' },
        { id: 'write-in-0', name: 'W', isWriteIn: true },
      ],
    };

    expect(
      safeParse(t.CandidateContestSchema, candidateContest).unsafeUnwrapErr()
        .issues
    ).toEqual([
      expect.objectContaining({
        path: ['candidates', 1, 'isWriteIn'],
        message:
          "Contest 'CC' lists write-in candidate 'write-in-0'. Write-ins must be enabled with allowWriteIns instead.",
      }),
    ]);
  }
});

test('a contest must have at least one candidate option if write-ins are not allowed', () => {
  const candidateContest: t.CandidateContest = {
    id: 'CC',
    type: 'candidate',
    title: 'CC',
    districtId: unsafeParse(t.DistrictIdSchema, 'D'),
    allowWriteIns: false,
    seats: 1,
    candidates: [],
  };

  expect(
    safeParse(t.CandidateContestSchema, candidateContest).unsafeUnwrapErr()
      .issues[0]!.message
  ).toEqual('Contest must have at least one candidate or allow write-ins.');
});

test('a straight-party contest parses', () => {
  const straightPartyContest: t.StraightPartyContest = {
    id: 'SP',
    type: 'straight-party',
    title: 'SP',
    districtId: unsafeParse(t.DistrictIdSchema, 'D'),
    optionIds: ['party-1', 'party-2'],
  };

  expect(
    unsafeParse(t.StraightPartyContestSchema, straightPartyContest)
  ).toEqual(straightPartyContest);
  expect(unsafeParse(t.ContestSchema, straightPartyContest)).toEqual(
    straightPartyContest
  );
  safeParse(t.StraightPartyContestSchema, {
    ...straightPartyContest,
    optionIds: [],
  }).unsafeUnwrapErr();
});
