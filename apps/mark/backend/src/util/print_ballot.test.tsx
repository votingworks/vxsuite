import { describe, expect, test, vi } from 'vitest';
import { Buffer } from 'node:buffer';

import {
  electionGeneralFixtures,
  electionStraightPartyFixtures,
} from '@votingworks/fixtures';
import {
  generateMarkOverlay,
  NO_PRINT_CALIBRATION,
  type MarkOverlayParams,
  type PrintCalibration,
} from '@votingworks/hmpb';
import {
  BallotType,
  type CandidateContest,
  type CandidateOrderings,
  type ContestPosition,
  type ElectionDefinition,
  getContests,
  HmpbBallotPaperSize,
  type SheetPositions,
  type SystemSettings,
  type UiStringsPackage,
  type Vote,
  type VotesDict,
} from '@votingworks/types';
import { getPdfPageCount } from '@votingworks/image-utils/pdf';
import {
  type PrintFunction,
  PrintSides,
  type RenderSpec,
  renderToPdf,
  SummaryBallotLayoutRenderer,
  type Printer,
} from '@votingworks/printing';

import {
  BackendLanguageContextProvider,
  BmdPaperBallot,
  filterVotesForContests,
} from '@votingworks/ui';
import type {
  BallotPositionsStore,
  CandidateOrderingsStore,
  UiStringsStore,
} from '@votingworks/backend';
import {
  assertDefined,
  find,
  ok,
  throwIllegalValue,
} from '@votingworks/basics';
import { mockConstructor } from '@votingworks/test-utils';
import { encodeSummaryBallotPage } from '@votingworks/ballot-encoder';
import { makeDerivedStraightPartyVotesExplicit } from '@votingworks/utils';
import type { Store } from '../store.ts';
import { closeLayoutRenderer, printBallot } from './print_ballot.tsx';

vi.mock('@votingworks/hmpb');
vi.mock('@votingworks/printing');
vi.mock(import('@votingworks/image-utils/pdf'), async (importActual) => ({
  ...(await importActual()),
  getPdfPageCount: vi.fn(),
}));
vi.mock(import('@votingworks/ui'), async (importActual) => ({
  ...(await importActual()),
  BackendLanguageContextProvider: vi.fn(),
  BmdPaperBallot: vi.fn(),
  filterVotesForContests: vi.fn(),
}));
// Spy on the encoder without changing what it produces: rendered ballots are
// compared against image snapshots elsewhere in this suite.
vi.mock(import('@votingworks/ballot-encoder'), async (importActual) => {
  const actual = await importActual();
  return {
    ...actual,
    encodeSummaryBallotPage: vi.fn(actual.encodeSummaryBallotPage),
  };
});

vi.mock(import('@votingworks/utils'), async (importActual) => {
  const actual = await importActual();
  return {
    ...actual,
    makeDerivedStraightPartyVotesExplicit: vi.fn(
      actual.makeDerivedStraightPartyVotesExplicit
    ),
  };
});

const electionDefBase = electionGeneralFixtures.readElectionDefinition();

const mockContestPosition: ContestPosition = {
  bounds: { column: 0, height: 1, row: 3, width: 4 },
  contestId: 'contest-1',
  options: [],
};

const mockPositions: SheetPositions[] = [
  [[mockContestPosition], []],
  [[], []],
];

describe(`printMode === "marks_on_preprinted_ballot"`, () => {
  const testValidSizes = test.each<HmpbBallotPaperSize>(
    Object.values(HmpbBallotPaperSize)
  );

  testValidSizes('prints bubble marks - %s', async (size) => {
    const electionDefinition = mockElection({
      paperSize: size,
    });
    const ballotStyle = electionDefinition.election.ballotStyles[0]!;
    const mockVotes: VotesDict = {
      foo: ['yes'],
      bar: [{ id: 'one', name: 'Hon. One III' }],
    };

    const mockCalibration: PrintCalibration = {
      offsetMmX: 0.5,
      offsetMmY: -0.5,
    };

    const mockMarkedBallotPdf = Uint8Array.of(0xca, 0xfe, 0xf0, 0x0d);

    vi.mocked(generateMarkOverlay).mockImplementation((p) => {
      expect(p).toEqual<MarkOverlayParams>({
        calibration: mockCalibration,
        contests: electionDefinition.election.contests,
        positions: mockPositions,
        size: electionDefinition.election.ballotLayout.paperSize,
        votes: mockVotes,
      });

      return Promise.resolve(mockMarkedBallotPdf);
    });

    const mockPrint = vi.fn<PrintFunction>();
    await printBallot({
      ballotStyleId: ballotStyle.id,
      languageCode: 'unused',
      precinctId: 'unused',
      printer: mockPrinter({ print: mockPrint }),
      store: mockStore({
        getBallotPositionsStore: () =>
          mockBallotPositionsStore({
            getPositions: (styleId) => {
              expect(styleId).toEqual(ballotStyle.id);
              return mockPositions;
            },
          }),
        getCandidateOrderingsStore: () =>
          mockCandidateOrderingsStore({
            getCandidateOrderings: (bs) => {
              expect(bs.groupId).toEqual(ballotStyle.groupId);
              return ballotStyle.orderedCandidatesByContest ?? null;
            },
          }),
        getElectionRecord: () => ({
          electionDefinition,
          electionPackageHash: 'unused',
        }),
        getPrintCalibration: () => mockCalibration,
        getSystemSettings: () => {
          const settings: Partial<SystemSettings> = {
            bmdPrintMode: 'marks_on_preprinted_ballot',
          };
          return settings as SystemSettings;
        },
      }),
      votes: mockVotes,
    });

    expect(mockPrint.mock.calls).toEqual<Array<Parameters<PrintFunction>>>([
      [
        {
          data: mockMarkedBallotPdf,
          sides: PrintSides.TwoSidedLongEdge,
          size,
        },
      ],
    ]);
  });
});

describe(`printMode === "summary"`, () => {
  test('prints summary ballot', async () => {
    const electionDefinition = electionDefBase;
    const ballotStyle = electionDefinition.election.ballotStyles[0]!;
    const allContests = getContests({
      ballotStyle,
      election: electionDefinition.election,
    });
    const mockVotes: VotesDict = { foo: ['yes'] };

    vi.mocked(BackendLanguageContextProvider).mockImplementation((p) => (
      <div>{p.children}</div>
    ));
    vi.mocked(BmdPaperBallot).mockImplementation(() => (
      <div>ballot content</div>
    ));

    const mockStoreOrderings: CandidateOrderings = {
      contest1: [{ id: 'just-needs-to-match-props' }],
    };

    const mockUiStrings: UiStringsPackage = { 'es-US': { hello: 'hola' } };
    // Must be a precinct this ballot style actually covers: the encoder
    // rejects an unknown precinct rather than guessing at an index.
    const mockPrecinctId = assertDefined(ballotStyle.precincts[0]);
    const mockPdf = Uint8Array.of(0xca, 0xfe);
    vi.mocked(renderToPdf).mockImplementation((spec) => {
      expect(spec).toEqual<RenderSpec>({
        document: (
          <BackendLanguageContextProvider
            currentLanguageCode="es-US"
            uiStringsPackage={mockUiStrings}
          >
            <BmdPaperBallot
              electionDefinition={electionDefinition}
              ballotStyle={ballotStyle}
              candidateOrderings={mockStoreOrderings}
              precinctId={mockPrecinctId}
              votes={mockVotes}
              isLiveMode
              machineType="mark"
              pageNumber={1}
              totalPages={1}
              contestsForPage={allContests}
              encodedBallot={expect.any(Uint8Array)}
            />
          </BackendLanguageContextProvider>
        ),
      });

      return Promise.resolve(ok(mockPdf));
    });
    vi.mocked(getPdfPageCount).mockResolvedValue(1);

    const mockPrint = vi.fn<PrintFunction>();
    await printBallot({
      ballotStyleId: ballotStyle.id,
      languageCode: 'es-US',
      precinctId: mockPrecinctId,
      printer: mockPrinter({ print: mockPrint }),
      store: mockStore({
        getCandidateOrderingsStore: () =>
          mockCandidateOrderingsStore({
            getCandidateOrderings: (bs) => {
              expect(bs.groupId).toEqual(ballotStyle.groupId);
              return mockStoreOrderings;
            },
          }),
        getElectionRecord: () => ({
          electionDefinition,
          electionPackageHash: 'unused',
        }),
        getSystemSettings: () => {
          const settings: Partial<SystemSettings> = {
            bmdPrintMode: 'summary',
          };
          return settings as SystemSettings;
        },
        getTestMode: () => false,
        getUiStringsStore: () =>
          mockUiStringsStore({
            getAllUiStrings: () => mockUiStrings,
          }),
      }),
      votes: mockVotes,
    });

    // The QR payload is built here rather than inside BmdPaperBallot, so this
    // is where the ballot data reaching the encoder gets checked.
    expect(encodeSummaryBallotPage).toHaveBeenCalledWith(
      electionDefinition.election,
      expect.objectContaining({
        ballotHash: electionDefinition.ballotHash,
        ballotStyleId: ballotStyle.id,
        precinctId: mockPrecinctId,
        votes: mockVotes,
        isTestMode: false,
        ballotType: BallotType.Precinct,
        pageNumber: 1,
        totalPages: 1,
        ballotAuditId: expect.any(String),
        contests: allContests,
      })
    );

    // Single-page: should NOT initialize SummaryBallotLayoutRenderer
    expect(SummaryBallotLayoutRenderer).not.toHaveBeenCalled();
    expect(getPdfPageCount).toHaveBeenCalledWith(mockPdf);
    expect(renderToPdf).toHaveBeenCalledTimes(1);
    expect(mockPrint.mock.calls).toEqual<Array<Parameters<PrintFunction>>>([
      [
        {
          data: mockPdf,
          sides: PrintSides.OneSided,
        },
      ],
    ]);
  });

  test('prints multi-page summary ballot with correct page structure', async () => {
    // Reset shared renderer so our new mock is picked up
    await closeLayoutRenderer();

    const electionDefinition = electionDefBase;
    const { election } = electionDefinition;
    const ballotStyle = election.ballotStyles[0]!;
    const precinctId = ballotStyle.precincts[0]!;

    // Get real contest IDs from the election and split them into two pages
    const allContests = election.contests.filter((c) =>
      ballotStyle.districts.includes(c.districtId)
    );
    const page1ContestIds = allContests.slice(0, 5).map((c) => c.id);
    const page2ContestIds = allContests.slice(5).map((c) => c.id);

    // Override SummaryBallotLayoutRenderer mock to return 2 pages.
    vi.mocked(SummaryBallotLayoutRenderer).mockImplementation(
      mockConstructor(
        () =>
          ({
            computePageBreaks: vi.fn().mockResolvedValue([
              {
                pageNumber: 1,
                contestIds: page1ContestIds,
                layout: { page: 1 },
              },
              {
                pageNumber: 2,
                contestIds: page2ContestIds,
                layout: { page: 2 },
              },
            ]),
            close: vi.fn().mockResolvedValue(undefined),
          }) as unknown as SummaryBallotLayoutRenderer
      )
    );

    function firstVoteFor(contestId: string): Vote {
      const contest = assertDefined(
        allContests.find((c) => c.id === contestId)
      );
      switch (contest.type) {
        case 'candidate':
          return contest.candidates.slice(0, 1);
        case 'yesno':
          return [contest.options[0].id];
        case 'straight-party':
          return [contest.optionIds[0]!];
        default:
          return throwIllegalValue(contest);
      }
    }

    const mockVotes: VotesDict = {
      [page1ContestIds[0]!]: firstVoteFor(page1ContestIds[0]!),
      [page2ContestIds[0]!]: firstVoteFor(page2ContestIds[0]!),
    };

    // Mock filterVotesForContests to track calls and return filtered votes
    const filterCalls: Array<{ votes: VotesDict; contestIds: string[] }> = [];
    vi.mocked(filterVotesForContests).mockImplementation((votes, contests) => {
      const contestIds = contests.map((c) => c.id);
      filterCalls.push({ votes, contestIds });
      const filtered: VotesDict = {};
      for (const [id, vote] of Object.entries(votes)) {
        if (contestIds.includes(id)) {
          filtered[id] = vote;
        }
      }
      return filtered;
    });

    vi.mocked(BackendLanguageContextProvider).mockImplementation((p) => (
      <div>{p.children}</div>
    ));
    vi.mocked(BmdPaperBallot).mockImplementation(() => <div>ballot</div>);

    const mockUiStrings: UiStringsPackage = {};
    const mockOptimisticPdf = Uint8Array.of(0xff);
    const mockMultiPagePdf = Uint8Array.of(0x02);

    // Optimistic render returns a PDF that getPdfPageCount reports as 2 pages
    vi.mocked(getPdfPageCount).mockResolvedValue(2);

    // renderToPdf called twice: optimistic single-page (discarded), then multi-page
    let renderCallCount = 0;
    vi.mocked(renderToPdf).mockImplementation(() => {
      renderCallCount += 1;
      return Promise.resolve(
        ok(renderCallCount === 1 ? mockOptimisticPdf : mockMultiPagePdf)
      );
    });

    const mockPrint = vi.fn<PrintFunction>();
    await printBallot({
      ballotStyleId: ballotStyle.id,
      languageCode: 'en',
      precinctId,
      printer: mockPrinter({ print: mockPrint }),
      store: mockStore({
        getCandidateOrderingsStore: () =>
          mockCandidateOrderingsStore({
            getCandidateOrderings: (bs) => {
              expect(bs.groupId).toEqual(ballotStyle.groupId);
              return ballotStyle.orderedCandidatesByContest ?? null;
            },
          }),
        getElectionRecord: () => ({
          electionDefinition,
          electionPackageHash: 'unused',
        }),
        getSystemSettings: () => {
          const settings: Partial<SystemSettings> = {
            bmdPrintMode: 'summary',
          };
          return settings as SystemSettings;
        },
        getTestMode: () => false,
        getUiStringsStore: () =>
          mockUiStringsStore({
            getAllUiStrings: () => mockUiStrings,
          }),
      }),
      votes: mockVotes,
    });

    // Printed PDF should be from the second (multi-page) render
    expect(mockPrint).toHaveBeenCalledTimes(1);
    expect(mockPrint.mock.calls[0]).toEqual([
      {
        data: mockMultiPagePdf,
        sides: PrintSides.OneSided,
      },
    ]);

    // renderToPdf called twice: optimistic then multi-page
    const renderCalls = vi.mocked(renderToPdf).mock.calls;
    expect(renderCalls).toHaveLength(2);

    // filterVotesForContests should be called once per page with correct contests
    expect(filterCalls).toHaveLength(2);
    expect([...filterCalls[0]!.contestIds].sort()).toEqual(
      [...page1ContestIds].sort()
    );
    expect([...filterCalls[1]!.contestIds].sort()).toEqual(
      [...page2ContestIds].sort()
    );

    // Verify BmdPaperBallot props via the JSX passed to the second renderToPdf call
    const wrapperElement = renderCalls[1]![0].document as React.ReactElement;
    const pageElements = wrapperElement.props.children as React.ReactElement[];

    const page1Element = pageElements[0]!;
    const page1BmdElement = page1Element.props.children as React.ReactElement;
    const page1Props = page1BmdElement.props;
    expect(page1Props.pageNumber).toEqual(1);
    expect(page1Props.totalPages).toEqual(2);
    expect(
      page1Props.contestsForPage?.map((c: { id: string }) => c.id).sort()
    ).toEqual([...page1ContestIds].sort());

    const page2Element = pageElements[1]!;
    const page2BmdElement = page2Element.props.children as React.ReactElement;
    const page2Props = page2BmdElement.props;
    expect(page2Props.pageNumber).toEqual(2);
    expect(page2Props.totalPages).toEqual(2);

    // The audit id now travels in the encoded payload rather than as a prop.
    // Both pages must carry the same one so they can be correlated after they
    // are physically separated by scanning.
    // The first call is the optimistic single-page attempt that gets discarded
    // once it turns out not to fit; the multi-page render follows it.
    const encodedPages = vi
      .mocked(encodeSummaryBallotPage)
      .mock.calls.slice(-2);
    const [, firstPage] = encodedPages[0]!;
    const [, secondPage] = encodedPages[1]!;
    expect(firstPage.ballotAuditId).toBeDefined();
    expect(firstPage.ballotAuditId).toEqual(secondPage.ballotAuditId);
    expect(firstPage.pageNumber).toEqual(1);
    expect(secondPage.pageNumber).toEqual(2);

    expect(
      page2Props.contestsForPage?.map((c: { id: string }) => c.id).sort()
    ).toEqual([...page2ContestIds].sort());
  });

  test('multi-page ballot uses live mode correctly', async () => {
    await closeLayoutRenderer();

    const electionDefinition = electionDefBase;
    const { election } = electionDefinition;
    const ballotStyle = election.ballotStyles[0]!;
    const precinctId = ballotStyle.precincts[0]!;

    const allContests = election.contests.filter((c) =>
      ballotStyle.districts.includes(c.districtId)
    );
    const contestIds = allContests.map((c) => c.id);

    vi.mocked(SummaryBallotLayoutRenderer).mockImplementation(
      mockConstructor(
        () =>
          ({
            computePageBreaks: vi.fn().mockResolvedValue([
              { pageNumber: 1, contestIds, layout: {} },
              { pageNumber: 2, contestIds: [], layout: {} },
            ]),
            close: vi.fn().mockResolvedValue(undefined),
          }) as unknown as SummaryBallotLayoutRenderer
      )
    );

    vi.mocked(getPdfPageCount).mockResolvedValue(2);
    vi.mocked(filterVotesForContests).mockReturnValue({});
    vi.mocked(BackendLanguageContextProvider).mockImplementation((p) => (
      <div>{p.children}</div>
    ));
    vi.mocked(BmdPaperBallot).mockImplementation(() => <div>ballot</div>);
    vi.mocked(renderToPdf).mockResolvedValue(ok(Uint8Array.of(0x00)));

    const mockPrint = vi.fn<PrintFunction>();

    // Test with test mode ON (isLiveMode should be false)
    await printBallot({
      ballotStyleId: ballotStyle.id,
      languageCode: 'en',
      precinctId,
      printer: mockPrinter({ print: mockPrint }),
      store: mockStore({
        getCandidateOrderingsStore: () =>
          mockCandidateOrderingsStore({
            getCandidateOrderings: (bs) => {
              expect(bs.groupId).toEqual(ballotStyle.groupId);
              return ballotStyle.orderedCandidatesByContest ?? null;
            },
          }),
        getElectionRecord: () => ({
          electionDefinition,
          electionPackageHash: 'unused',
        }),
        getSystemSettings: () => {
          const settings: Partial<SystemSettings> = {
            bmdPrintMode: 'summary',
          };
          return settings as SystemSettings;
        },
        getTestMode: () => true,
        getUiStringsStore: () =>
          mockUiStringsStore({ getAllUiStrings: () => ({}) }),
      }),
      votes: {},
    });

    // renderToPdf called twice: optimistic then multi-page
    const renderCalls = vi.mocked(renderToPdf).mock.calls;
    expect(renderCalls).toHaveLength(2);
    // All pages should have isLiveMode: false when in test mode (check second call)
    const wrapperElement = renderCalls[1]![0].document as React.ReactElement;
    const pageElements = wrapperElement.props.children as React.ReactElement[];
    for (const pageElement of pageElements) {
      const bmdElement = pageElement.props.children as React.ReactElement;
      expect(bmdElement.props.isLiveMode).toEqual(false);
    }
  });
});

describe(`printMode === "bubble_ballot"`, () => {
  const testValidSizes = test.each<HmpbBallotPaperSize>(
    Object.values(HmpbBallotPaperSize)
  );

  testValidSizes('prints bubble ballot with marks - %s', async (size) => {
    const electionDefinition = mockElection({
      paperSize: size,
    });
    const ballotStyle = electionDefinition.election.ballotStyles[0]!;
    const mockVotes: VotesDict = {
      foo: ['yes'],
      bar: [{ id: 'one', name: 'Hon. One III' }],
    };

    const mockBallotPdf = Uint8Array.of(0xba, 0x11, 0x07);
    const mockMarkedBallotPdf = Uint8Array.of(0xca, 0xfe, 0xf0, 0x0d);

    vi.mocked(generateMarkOverlay).mockImplementation((p) => {
      expect(p).toEqual<MarkOverlayParams>({
        baseBallotPdf: mockBallotPdf,
        calibration: NO_PRINT_CALIBRATION,
        contests: electionDefinition.election.contests,
        positions: mockPositions,
        size: electionDefinition.election.ballotLayout.paperSize,
        votes: mockVotes,
      });

      return Promise.resolve(mockMarkedBallotPdf);
    });

    const mockPrint = vi.fn<PrintFunction>();
    await printBallot({
      ballotStyleId: ballotStyle.id,
      languageCode: 'unused',
      precinctId: 'precinct-1',
      printer: mockPrinter({ print: mockPrint }),
      store: mockStore({
        getBallot: ({ ballotStyleId, precinctId, isLiveMode }) => {
          expect(ballotStyleId).toEqual(ballotStyle.id);
          expect(precinctId).toEqual('precinct-1');
          expect(isLiveMode).toEqual(true);

          return {
            ballotStyleId,
            precinctId,
            ballotType: BallotType.Precinct,
            ballotMode: 'official' as const,
            encodedBallot: Buffer.from(mockBallotPdf).toString('base64'),
          };
        },
        getBallotPositionsStore: () =>
          mockBallotPositionsStore({
            getPositions: (styleId) => {
              expect(styleId).toEqual(ballotStyle.id);
              return mockPositions;
            },
          }),
        getCandidateOrderingsStore: () =>
          mockCandidateOrderingsStore({
            getCandidateOrderings: (bs) => {
              expect(bs.groupId).toEqual(ballotStyle.groupId);
              return ballotStyle.orderedCandidatesByContest ?? null;
            },
          }),
        getElectionRecord: () => ({
          electionDefinition,
          electionPackageHash: 'unused',
        }),
        getSystemSettings: () => {
          const settings: Partial<SystemSettings> = {
            bmdPrintMode: 'bubble_ballot',
          };
          return settings as SystemSettings;
        },
        getTestMode: () => false,
      }),
      votes: mockVotes,
    });

    expect(mockPrint.mock.calls).toEqual<Array<Parameters<PrintFunction>>>([
      [
        {
          data: mockMarkedBallotPdf,
          sides: PrintSides.TwoSidedLongEdge,
          size,
        },
      ],
    ]);
  });
});

describe('straight party votes', () => {
  const electionDefinition =
    electionStraightPartyFixtures.readElectionDefinition();
  const { election } = electionDefinition;
  const ballotStyle = election.ballotStyles[0]!;
  const precinctId = ballotStyle.precincts[0]!;
  const votes: VotesDict = { 'straight-party-ticket': ['0'] };
  const president = find(
    getContests({ ballotStyle, election }),
    (c): c is CandidateContest => c.id === 'president'
  );
  const derivedPresidentVote = [
    find(president.candidates, (c) => c.id === 'barchi-hallaren'),
  ];

  const otherCandidate = find(
    president.candidates,
    (c) => c.id !== 'barchi-hallaren'
  );

  const mockCandidateOrderings: CandidateOrderings = {
    [president.id]: [otherCandidate, derivedPresidentVote[0]!],
  };

  function printWithMode(bmdPrintMode: SystemSettings['bmdPrintMode']) {
    return printBallot({
      ballotStyleId: ballotStyle.id,
      languageCode: 'en',
      precinctId,
      printer: mockPrinter({ print: vi.fn<PrintFunction>() }),
      store: mockStore({
        getBallot: () => ({
          ballotStyleId: ballotStyle.id,
          precinctId,
          ballotType: BallotType.Precinct,
          ballotMode: 'official' as const,
          encodedBallot: '',
        }),
        getBallotPositionsStore: () =>
          mockBallotPositionsStore({
            getPositions: () => mockPositions,
          }),
        getCandidateOrderingsStore: () =>
          mockCandidateOrderingsStore({
            getCandidateOrderings: (bs) => {
              expect(bs.groupId).toEqual(ballotStyle.groupId);
              return mockCandidateOrderings;
            },
          }),
        getElectionRecord: () => ({
          electionDefinition,
          electionPackageHash: 'unused',
        }),
        getPrintCalibration: () => NO_PRINT_CALIBRATION,
        getSystemSettings: () => {
          const settings: Partial<SystemSettings> = { bmdPrintMode };
          return settings as SystemSettings;
        },
        getTestMode: () => false,
        getUiStringsStore: () =>
          mockUiStringsStore({ getAllUiStrings: () => ({}) }),
      }),
      votes,
    });
  }

  test('summary ballot includes derived votes', async () => {
    vi.mocked(BackendLanguageContextProvider).mockImplementation((p) => (
      <div>{p.children}</div>
    ));
    vi.mocked(BmdPaperBallot).mockImplementation(() => <div />);
    vi.mocked(renderToPdf).mockResolvedValue(ok(Uint8Array.of()));
    vi.mocked(getPdfPageCount).mockResolvedValue(1);
    vi.mocked(encodeSummaryBallotPage).mockClear();

    await printWithMode('summary');

    const [, encodeParams] = vi.mocked(encodeSummaryBallotPage).mock.calls[0]!;
    expect(encodeParams.votes['straight-party-ticket']).toEqual(['0']);
    expect(encodeParams.votes['president']).toEqual(derivedPresidentVote);
    const [{ document }] = vi.mocked(renderToPdf).mock.lastCall!;
    const ballot = (document as JSX.Element).props.children as JSX.Element;
    expect(ballot.props).toMatchObject({ votes: encodeParams.votes });

    expect(
      vi.mocked(makeDerivedStraightPartyVotesExplicit).mock.lastCall?.[0]
        .orderings
    ).toEqual(mockCandidateOrderings);
  });

  test.each<SystemSettings['bmdPrintMode']>([
    'bubble_ballot',
    'marks_on_preprinted_ballot',
  ])('%s includes derived votes', async (bmdPrintMode) => {
    vi.mocked(generateMarkOverlay).mockResolvedValue(Uint8Array.of());

    await printWithMode(bmdPrintMode);

    const [params] = vi.mocked(generateMarkOverlay).mock.lastCall!;
    expect(params.votes['straight-party-ticket']).toEqual(['0']);
    expect(params.votes['president']).toEqual(derivedPresidentVote);

    expect(
      vi.mocked(makeDerivedStraightPartyVotesExplicit).mock.lastCall?.[0]
        .orderings
    ).toEqual(mockCandidateOrderings);
  });
});

interface MockElectionOpts {
  paperSize?: HmpbBallotPaperSize;
}

function mockElection(opts: MockElectionOpts = {}): ElectionDefinition {
  return {
    ...electionDefBase,
    election: {
      ...electionDefBase.election,
      ballotLayout: {
        ...electionDefBase.election.ballotLayout,
        paperSize: opts.paperSize || HmpbBallotPaperSize.Letter,
      },
    },
  };
}

function mockPrinter(mocks: Partial<Printer>) {
  return mocks as unknown as Printer;
}

function mockStore(mocks: Partial<Store>) {
  return mocks as unknown as Store;
}

function mockBallotPositionsStore(mocks: Partial<BallotPositionsStore>) {
  return mocks as unknown as BallotPositionsStore;
}

function mockCandidateOrderingsStore(mocks: Partial<CandidateOrderingsStore>) {
  return mocks as unknown as CandidateOrderingsStore;
}

function mockUiStringsStore(mocks: Partial<UiStringsStore>) {
  return mocks as unknown as UiStringsStore;
}
