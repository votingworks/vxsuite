import { beforeEach, expect, test, vi } from 'vitest';
import { readElectionGeneralDefinition } from '@votingworks/fixtures';
import {
  type BallotStyle,
  type BallotStyleId,
  type District,
  type Election,
  type ElectionDefinition,
  type Party,
  type Precinct,
  getContests,
} from '@votingworks/types';
import {
  hasTextAcrossElements,
  TestLanguageCode,
} from '@votingworks/test-utils';
import { render, screen } from '../../test/react_testing_library.tsx';
import { BallotStyleReadinessReport } from './ballot_style_readiness_report.tsx';

const electionGeneralDefinition = readElectionGeneralDefinition();
const electionGeneral = electionGeneralDefinition.election;

vi.mock(import('./report_header.tsx'));

const { ENGLISH, SPANISH } = TestLanguageCode;

interface BallotStyleSpec {
  districtNames: string[];
  id: BallotStyleId;
  languages: string[];
  partyName?: string;
  precinctNames: string[];
}

function replaceBallotStyles(
  electionDefinition: ElectionDefinition,
  ballotStyleSpecs: BallotStyleSpec[]
): ElectionDefinition {
  const { election } = electionDefinition;
  const newParties: Party[] = [];
  const newDistricts: District[] = [];
  const newPrecincts: Precinct[] = [];
  const newBallotStyles: BallotStyle[] = [];

  for (const spec of ballotStyleSpecs) {
    const districts = spec.districtNames.map<District>((name) => ({
      id: `${spec.id} - district - ${name}`,
      name,
    }));
    const precincts = spec.precinctNames.map<Precinct>((name) => ({
      id: `${spec.id} - precinct - ${name}`,
      name,
      districtIds: districts.map((d) => d.id),
    }));
    const party: Party | undefined = spec.partyName
      ? {
          id: `${spec.id} - party - ${spec.partyName}`,
          name: spec.partyName.substring(0, 3),
          fullName: spec.partyName,
          abbrev: spec.partyName.substring(0, 2),
        }
      : undefined;

    newBallotStyles.push({
      districts: districts.map((d) => d.id),
      id: spec.id,
      groupId: spec.id,
      languages: spec.languages,
      precincts: precincts.map((p) => p.id),
      partyId: party?.id,
    });
    newDistricts.push(...districts);
    newPrecincts.push(...precincts);

    if (party) {
      newParties.push(party);
    }
  }

  return {
    ...electionDefinition,
    election: {
      ...electionDefinition.election,
      ballotStyles: newBallotStyles,
      districts: [...election.districts, ...newDistricts],
      precincts: [...election.precincts, ...newPrecincts],
      parties: [...election.parties, ...newParties],
    },
  };
}

function withPrimaryType(
  electionDef: ElectionDefinition,
  primaryType: Election['primaryType']
): ElectionDefinition {
  return {
    ...electionDef,
    election: { ...electionDef.election, primaryType, type: 'primary' },
  };
}

beforeEach(() => {
  vi.resetAllMocks();
});

test('renders multiple ballot styles', () => {
  render(
    <BallotStyleReadinessReport
      electionDefinition={electionGeneralDefinition}
    />
  );

  for (const ballotStyle of electionGeneral.ballotStyles) {
    screen.getByRole('heading', { name: `${ballotStyle.id}` });
  }
});

test.each([undefined, 'closed'] as Array<Election['primaryType']>)(
  'closed primary with `primaryType: %s` - shows party label',
  (primaryType) => {
    const base = withPrimaryType(electionGeneralDefinition, primaryType);
    const electionDefinition = replaceBallotStyles(base, [
      {
        districtNames: ['District 10', 'District 2'],
        id: 'ballot-style-1',
        languages: [SPANISH, ENGLISH],
        partyName: 'Pink Party',
        precinctNames: ['Precinct 20', 'Precinct 3'],
      },
    ]);

    render(
      <BallotStyleReadinessReport electionDefinition={electionDefinition} />
    );

    screen.getByText(
      hasTextAcrossElements(/Districts:.?District 2.?District 10/)
    );
    screen.getByText(
      hasTextAcrossElements(/Precincts:.?Precinct 3.?Precinct 20/)
    );
    screen.getByText(hasTextAcrossElements(/Language:.?Spanish/));
    screen.getByText(hasTextAcrossElements(/Party:.?Pink Party/));
  }
);

test('shows "No Party" for nonpartisan closed primary ballot styles', () => {
  const base = withPrimaryType(electionGeneralDefinition, 'closed');
  const electionDefinition = replaceBallotStyles(base, [
    {
      districtNames: ['District 2'],
      id: 'ballot-style-1',
      languages: [ENGLISH],
      partyName: 'Pink Party',
      precinctNames: ['Precinct 20'],
    },
    {
      districtNames: ['District 3'],
      id: 'ballot-style-2',
      languages: [ENGLISH],
      precinctNames: ['Precinct 30'],
    },
  ]);

  render(
    <BallotStyleReadinessReport electionDefinition={electionDefinition} />
  );

  screen.getByText(hasTextAcrossElements(/Party:.?Pink Party/));
  screen.getByText(hasTextAcrossElements(/Party:.?No Party/));
});

test.each([undefined, 'combined'] as Array<Election['primaryType']>)(
  'combined primary with `primaryType: %s` - omits party label',
  (primaryType) => {
    const base = withPrimaryType(electionGeneralDefinition, primaryType);
    const electionDefinition = replaceBallotStyles(base, [
      {
        districtNames: ['District 2'],
        id: 'ballot-style-1',
        languages: [ENGLISH],
        precinctNames: ['Precinct 20'],
      },
    ]);

    render(
      <BallotStyleReadinessReport electionDefinition={electionDefinition} />
    );

    screen.getByText(hasTextAcrossElements(/Districts:.?District 2/));
    screen.getByText(hasTextAcrossElements(/Precincts:.?Precinct 20/));
    expect(
      screen.queryByText(hasTextAcrossElements(/Party:/i))
    ).not.toBeInTheDocument();
  }
);

test('general election', () => {
  const electionDefinition = replaceBallotStyles(electionGeneralDefinition, [
    {
      districtNames: ['District 2'],
      id: 'ballot-style-1',
      languages: [ENGLISH],
      precinctNames: ['Precinct 20'],
    },
  ]);

  render(
    <BallotStyleReadinessReport electionDefinition={electionDefinition} />
  );

  screen.getByText(hasTextAcrossElements(/Districts:.?District 2/));
  screen.getByText(hasTextAcrossElements(/Precincts:.?Precinct 20/));
  screen.getByText(hasTextAcrossElements(/Language:.?English/));
  expect(
    screen.queryByText(hasTextAcrossElements(/Party:/i))
  ).not.toBeInTheDocument();
});

test('renders contests', () => {
  for (const ballotStyle of electionGeneral.ballotStyles) {
    const election: Election = {
      ...electionGeneralDefinition.election,
      ballotStyles: [ballotStyle],
    };

    const electionDefinition: ElectionDefinition = {
      ...electionGeneralDefinition,
      election,
    };

    const { unmount } = render(
      <BallotStyleReadinessReport electionDefinition={electionDefinition} />
    );

    for (const contest of getContests({ ballotStyle, election })) {
      if (contest.type === 'candidate') {
        screen.getByText(
          hasTextAcrossElements(`[Vote for ${contest.seats}] ${contest.title}`)
        );
      } else {
        screen.getByText(contest.title);
      }
    }

    unmount();
  }
});
