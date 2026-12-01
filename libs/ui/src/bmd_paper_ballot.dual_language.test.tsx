import { beforeEach, describe, expect, test, vi } from 'vitest';
import {
  type CandidateContest,
  type Election,
  type ElectionDefinition,
  ElectionStringKey,
  type VotesDict,
  type YesNoContest,
  getContests,
  straightPartyNotYetImplemented,
} from '@votingworks/types';
import { readElectionGeneralDefinition } from '@votingworks/fixtures';

import { generateBallotStyleId } from '@votingworks/utils';
import { assertDefined, find } from '@votingworks/basics';
import { BmdPaperBallot } from './bmd_paper_ballot.tsx';
import { newTestContext as newUiStringsTestContext } from '../test/test_context.tsx';
import { UiString, type UiStringProps } from './ui_strings/ui_string.tsx';
import { useLanguageContext } from './ui_strings/language_context.tsx';
import { act, screen, waitFor } from '../test/react_testing_library.tsx';
import type { AppStringKey } from './index.ts';
import {
  generateCandidateVotes,
  generateYesNoVote,
} from './bmd_paper_ballot_test_utils.ts';

vi.mock(import('./qrcode.tsx'), async (importActual) => ({
  ...(await importActual()),
  QrCode: () => <span>QR code</span>,
}));

vi.mock(import('./ui_strings/ui_string.tsx'), async (importActual) => ({
  ...(await importActual()),
  UiString: vi.fn(),
}));

const MOCK_ENCODED_BALLOT = new Uint8Array([0, 1, 2, 3]);

const mockUiStringRenderer = vi.mocked(UiString);

const electionGeneralDefinition = readElectionGeneralDefinition();
const baseElection = electionGeneralDefinition.election;

const ballotLanguages = ['en', 'es-US'];
const election: Election = {
  ...baseElection,
  ballotStyles: baseElection.ballotStyles.flatMap((ballotStyle, i) =>
    ballotLanguages.map((languageCode) => ({
      ...ballotStyle,
      id: generateBallotStyleId({
        ballotStyleIndex: i + 1,
        languages: [languageCode],
      }),
      languages: [languageCode],
    }))
  ),
  seal: '<svg />',
};

const electionDefinition: ElectionDefinition = {
  ...electionGeneralDefinition,
  election,
};

type UiStringKey = ElectionStringKey | AppStringKey;

interface MockUiStringOutput {
  key: UiStringKey;
  languageCode: string;
  subKey?: string;
}

function getMockUiStringPrefix(languageCode: string) {
  return `~${languageCode}~`;
}

function generateMockUiString(params: MockUiStringOutput) {
  const { key, languageCode, subKey } = params;
  const subKeyString = subKey ? `.${subKey}` : '';

  return `${getMockUiStringPrefix(languageCode)} ${key}${subKeyString}`;
}

function expectDualLanguageString(
  params: Omit<MockUiStringOutput, 'languageCode'>
) {
  screen.getByText(generateMockUiString({ ...params, languageCode: 'es-US' }));
  screen.getByText(generateMockUiString({ ...params, languageCode: 'en' }));
}

function expectSingleLanguageString(params: MockUiStringOutput) {
  screen.getByText(generateMockUiString(params));

  const otherLanguage = params.languageCode === 'es-US' ? 'en' : 'es-US';

  expect(
    screen.queryByText(
      generateMockUiString({ ...params, languageCode: otherLanguage })
    )
  ).not.toBeInTheDocument();
}

const { getLanguageContext, mockApiClient, queryClient, render } =
  newUiStringsTestContext();

beforeEach(() => {
  mockApiClient.getAvailableLanguages.mockResolvedValueOnce(ballotLanguages);
  mockApiClient.getUiStrings.mockResolvedValue(null);

  mockUiStringRenderer.mockImplementation((props: UiStringProps) => {
    const { uiStringKey, uiStringSubKey } = props;
    const { currentLanguageCode } = assertDefined(useLanguageContext());

    return (
      <span data-testid={uiStringKey}>
        {generateMockUiString({
          key: uiStringKey as AppStringKey | ElectionStringKey,
          languageCode: currentLanguageCode,
          subKey: uiStringSubKey,
        })}
      </span>
    );
  });
});

describe('non-English ballot style', () => {
  const spanishBallotStyle = find(
    election.ballotStyles,
    (b) => b.languages[0] === 'es-US'
  );

  const contests = getContests({ ballotStyle: spanishBallotStyle, election });

  test('ballot header', async () => {
    render(
      <BmdPaperBallot
        ballotStyle={spanishBallotStyle}
        candidateOrderings={spanishBallotStyle.orderedCandidatesByContest}
        electionDefinition={electionDefinition}
        isLiveMode
        precinctId={spanishBallotStyle.precincts[0]!}
        votes={{}}
        onRendered={() => {}}
        machineType="markScan"
        pageNumber={1}
        totalPages={1}
        encodedBallot={MOCK_ENCODED_BALLOT}
        contestsForPage={contests}
      />
    );

    await screen.findAllByTestId(ElectionStringKey.ELECTION_TITLE);

    expectDualLanguageString({ key: 'titleOfficialBallot' });
    expectDualLanguageString({ key: ElectionStringKey.ELECTION_TITLE });
    expectDualLanguageString({ key: ElectionStringKey.ELECTION_DATE });
    expectDualLanguageString({ key: ElectionStringKey.JURISDICTION_NAME });
    expectDualLanguageString({ key: ElectionStringKey.STATE_NAME });
  });

  test('candidate contest', async () => {
    const contest: CandidateContest = {
      ...find(contests, (c): c is CandidateContest => c.type === 'candidate'),
      seats: 3,
    };
    const candidate = find(contest.candidates, (c) => !!c.partyIds?.[0]);

    render(
      <BmdPaperBallot
        ballotStyle={spanishBallotStyle}
        candidateOrderings={spanishBallotStyle.orderedCandidatesByContest}
        electionDefinition={{
          ...electionDefinition,
          election: { ...election, contests: [contest] },
        }}
        isLiveMode
        precinctId={spanishBallotStyle.precincts[0]!}
        votes={{
          [contest.id]: [
            candidate,
            { id: 'write-in', name: 'PRINCESS FIONA', isWriteIn: true },
          ],
        }}
        onRendered={() => {}}
        machineType="markScan"
        pageNumber={1}
        totalPages={1}
        encodedBallot={MOCK_ENCODED_BALLOT}
        contestsForPage={[contest]}
      />
    );

    await screen.findAllByTestId(ElectionStringKey.ELECTION_TITLE);

    expectDualLanguageString({
      key: ElectionStringKey.CONTEST_TITLE,
      subKey: contest.id,
    });

    expectSingleLanguageString({
      key: ElectionStringKey.CANDIDATE_NAME,
      languageCode: 'en',
      subKey: candidate.id,
    });

    for (const partyId of candidate.partyIds!) {
      expectSingleLanguageString({
        key: ElectionStringKey.PARTY_NAME,
        languageCode: 'es-US',
        subKey: partyId,
      });
    }

    screen.getByText('PRINCESS FIONA');
    expectDualLanguageString({ key: 'labelWriteInParenthesized' });

    expectDualLanguageString({ key: 'labelNumVotesUnused' });
  });

  test('candidate contest no votes', async () => {
    const contest: CandidateContest = find(
      contests,
      (c): c is CandidateContest => c.type === 'candidate'
    );

    render(
      <BmdPaperBallot
        ballotStyle={spanishBallotStyle}
        candidateOrderings={spanishBallotStyle.orderedCandidatesByContest}
        electionDefinition={{
          ...electionDefinition,
          election: { ...election, contests: [contest] },
        }}
        isLiveMode
        precinctId={spanishBallotStyle.precincts[0]!}
        votes={{}}
        onRendered={() => {}}
        machineType="markScan"
        pageNumber={1}
        totalPages={1}
        encodedBallot={MOCK_ENCODED_BALLOT}
        contestsForPage={[contest]}
      />
    );

    await screen.findAllByTestId(ElectionStringKey.ELECTION_TITLE);

    expectDualLanguageString({ key: 'noteBallotContestNoSelection' });
  });

  test('yes/no contest', async () => {
    const contest = find(
      contests,
      (c): c is YesNoContest => c.type === 'yesno'
    );
    render(
      <BmdPaperBallot
        ballotStyle={spanishBallotStyle}
        candidateOrderings={spanishBallotStyle.orderedCandidatesByContest}
        electionDefinition={{
          ...electionDefinition,
          election: { ...election, contests: [contest] },
        }}
        isLiveMode
        precinctId={spanishBallotStyle.precincts[0]!}
        votes={{ [contest.id]: [contest.options[0].id] }}
        onRendered={() => {}}
        machineType="markScan"
        pageNumber={1}
        totalPages={1}
        encodedBallot={MOCK_ENCODED_BALLOT}
        contestsForPage={[contest]}
      />
    );

    await screen.findAllByTestId(ElectionStringKey.ELECTION_TITLE);

    expectDualLanguageString({
      key: ElectionStringKey.CONTEST_TITLE,
      subKey: contest.id,
    });

    expectDualLanguageString({
      key: ElectionStringKey.CONTEST_OPTION_LABEL,
      subKey: contest.options[0].id,
    });
  });

  test('yes/no contest undervote', async () => {
    const contest = find(
      contests,
      (c): c is YesNoContest => c.type === 'yesno'
    );

    render(
      <BmdPaperBallot
        ballotStyle={spanishBallotStyle}
        candidateOrderings={spanishBallotStyle.orderedCandidatesByContest}
        electionDefinition={{
          ...electionDefinition,
          election: { ...election, contests: [contest] },
        }}
        isLiveMode
        precinctId={spanishBallotStyle.precincts[0]!}
        votes={{}}
        onRendered={() => {}}
        machineType="markScan"
        pageNumber={1}
        totalPages={1}
        encodedBallot={MOCK_ENCODED_BALLOT}
        contestsForPage={[contest]}
      />
    );

    await screen.findAllByTestId(ElectionStringKey.ELECTION_TITLE);

    expectDualLanguageString({
      key: ElectionStringKey.CONTEST_TITLE,
      subKey: contest.id,
    });

    expectDualLanguageString({ key: 'noteBallotContestNoSelection' });
  });
});

describe('English ballot style', () => {
  const englishBallotStyle = find(
    election.ballotStyles,
    (b) => b.languages[0] === 'en'
  );

  const contests = getContests({ ballotStyle: englishBallotStyle, election });

  test('all votes filled in', async () => {
    const votes: VotesDict = Object.fromEntries(
      contests.map((c) => {
        if (c.type === 'straight-party') {
          straightPartyNotYetImplemented();
        }
        return [
          c.id,
          c.type === 'yesno' ? generateYesNoVote(c) : generateCandidateVotes(c),
        ];
      })
    );

    const { container } = render(
      <BmdPaperBallot
        ballotStyle={englishBallotStyle}
        candidateOrderings={englishBallotStyle.orderedCandidatesByContest}
        electionDefinition={electionDefinition}
        isLiveMode
        precinctId={englishBallotStyle.precincts[0]!}
        votes={votes}
        onRendered={() => {}}
        machineType="markScan"
        pageNumber={1}
        totalPages={1}
        encodedBallot={MOCK_ENCODED_BALLOT}
        contestsForPage={contests}
      />
    );

    await waitFor(() => expect(getLanguageContext()).toBeDefined());

    // Change app-wide language to Spanish to verify ballot language is not
    // affected:
    act(() => getLanguageContext()!.setLanguage('es-US'));

    // The language change kicks off async resource loads (e.g. UiStringsLoader
    // fetching es-US strings/audio ids via react-query), which in turn drive
    // i18next resource updates and react-i18next re-renders. Rather than
    // racing those against a fixed-time waitFor (which previously flaked under
    // CI load when the loads took longer than the default 1000ms timeout),
    // wait on the actual, deterministic signal that all in-flight queries
    // triggered by the language switch have settled.
    await waitFor(() => expect(queryClient.isFetching()).toEqual(0), {
      timeout: 5000,
    });

    expect(getLanguageContext()?.currentLanguageCode).toEqual('es-US');
    expect(container).not.toHaveTextContent(
      new RegExp(getMockUiStringPrefix('es-US'))
    );
  });

  test('no votes', async () => {
    const { container } = render(
      <BmdPaperBallot
        ballotStyle={englishBallotStyle}
        candidateOrderings={englishBallotStyle.orderedCandidatesByContest}
        electionDefinition={electionDefinition}
        isLiveMode
        precinctId={englishBallotStyle.precincts[0]!}
        votes={{}}
        onRendered={() => {}}
        machineType="markScan"
        pageNumber={1}
        totalPages={1}
        encodedBallot={MOCK_ENCODED_BALLOT}
        contestsForPage={contests}
      />
    );

    await screen.findAllByTestId(ElectionStringKey.ELECTION_TITLE);

    expect(container).not.toHaveTextContent(
      new RegExp(getMockUiStringPrefix('es-US'))
    );
  });
});
