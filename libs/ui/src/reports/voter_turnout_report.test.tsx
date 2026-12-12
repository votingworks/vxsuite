import { expect, test } from 'vitest';
import { iter } from '@votingworks/basics';
import {
  electionPrimaryPrecinctSplitsFixtures,
  readElectionTwoPartyPrimaryDefinition,
} from '@votingworks/fixtures';
import { type ElectionDefinition, Tabulation } from '@votingworks/types';
import { screen, within } from '@testing-library/react';
import { render } from '../../test/react_testing_library.tsx';
import { VoterTurnoutReport } from './voter_turnout_report.tsx';
import { CERTIFICATION_SIGNATURES_LABEL } from './certification_signatures.tsx';

const electionDefinition = readElectionTwoPartyPrimaryDefinition();

const GENERATED_AT = new Date('2024-01-01T00:00:00.000Z');
const ELECTION_PACKAGE_HASH = 'test-hash';

// shorthand for a precinct-grouped card counts entry
function generateCardCounts(
  precinctId: string,
  bmd: number
): Tabulation.GroupOf<Tabulation.CardCounts> {
  return { precinctId, bmd: [bmd], hmpb: [] };
}

// Returns the three data cells (ballots cast, registered voters, turnout) for a named row.
// Each row in TurnoutGrid is exactly 4 consecutive <span> elements with no wrapper.
function getRow(
  grid: HTMLElement,
  name: string
): {
  ballotsCastCell: HTMLElement;
  rvCell: HTMLElement;
  turnoutCell: HTMLElement;
} {
  const nameCell = within(grid).getByText(name);
  const ballotsCastCell = nameCell.nextElementSibling as HTMLElement;
  const rvCell = ballotsCastCell.nextElementSibling as HTMLElement;
  const turnoutCell = rvCell.nextElementSibling as HTMLElement;
  return { ballotsCastCell, rvCell, turnoutCell };
}

test('renders precinct rows with ballots cast, registered voters, and turnout', () => {
  render(
    <VoterTurnoutReport
      electionDefinition={electionDefinition}
      electionPackageHash={ELECTION_PACKAGE_HASH}
      isOfficial={false}
      isTest={false}
      cardCountsList={[
        generateCardCounts('precinct-1', 200),
        generateCardCounts('precinct-2', 100),
      ]}
      registeredVoterCounts={{
        'precinct-1': { total: 500 },
        'precinct-2': { total: 400 },
      }}
      generatedAtTime={GENERATED_AT}
    />
  );

  const grid = screen.getByTestId('turnout-grid');

  // Precinct 1: 200 / 500 = 40.0%
  const row1 = getRow(grid, 'Precinct 1');
  expect(row1.ballotsCastCell).toHaveTextContent('200');
  expect(row1.rvCell).toHaveTextContent('500');
  expect(row1.turnoutCell).toHaveTextContent('40.0%');

  // Precinct 2: 100 / 400 = 25.0%
  const row2 = getRow(grid, 'Precinct 2');
  expect(row2.ballotsCastCell).toHaveTextContent('100');
  expect(row2.rvCell).toHaveTextContent('400');
  expect(row2.turnoutCell).toHaveTextContent('25.0%');

  // Total: 300 / 900 = 33.3%
  const totalRow = getRow(grid, 'Total');
  expect(totalRow.ballotsCastCell).toHaveTextContent('300');
  expect(totalRow.rvCell).toHaveTextContent('900');
  expect(totalRow.turnoutCell).toHaveTextContent('33.3%');
});

test('sums split registered voter counts into a single precinct row', () => {
  const splitElectionDef =
    electionPrimaryPrecinctSplitsFixtures.readElectionDefinition();

  render(
    <VoterTurnoutReport
      electionDefinition={splitElectionDef}
      electionPackageHash={ELECTION_PACKAGE_HASH}
      isOfficial={false}
      isTest={false}
      cardCountsList={[generateCardCounts('precinct-c2', 300)]}
      registeredVoterCounts={{
        'precinct-c1-w1-1': { total: 100 },
        'precinct-c1-w1-2': { total: 200 },
        'precinct-c1-w2': { total: 300 },
        'precinct-c2': {
          splits: {
            'precinct-c2-split-1': { total: 200 },
            'precinct-c2-split-2': { total: 150 },
          },
        },
      }}
      generatedAtTime={GENERATED_AT}
    />
  );

  const grid = screen.getByTestId('turnout-grid');
  // 200 + 150 = 350 registered voters for the split precinct; 300 / 350 = 85.7%
  const precinctRow = getRow(grid, 'Precinct 4');
  expect(precinctRow.ballotsCastCell).toHaveTextContent('300');
  expect(precinctRow.rvCell).toHaveTextContent('350');
  expect(precinctRow.turnoutCell).toHaveTextContent('85.7%');

  // Total: 300 / (100 + 200 + 300 + 350) = 300 / 950 = 31.6%
  const totalRow = getRow(grid, 'Total');
  expect(totalRow.ballotsCastCell).toHaveTextContent('300');
  expect(totalRow.rvCell).toHaveTextContent('950');
  expect(totalRow.turnoutCell).toHaveTextContent('31.6%');
});

test('shows em-dash for turnout when registered voters is 0', () => {
  render(
    <VoterTurnoutReport
      electionDefinition={electionDefinition}
      electionPackageHash={ELECTION_PACKAGE_HASH}
      isOfficial={false}
      isTest={false}
      cardCountsList={[generateCardCounts('precinct-1', 50)]}
      registeredVoterCounts={{
        'precinct-1': { total: 0 },
        'precinct-2': { total: 400 },
      }}
      generatedAtTime={GENERATED_AT}
    />
  );

  const grid = screen.getByTestId('turnout-grid');
  // precinct-1 has 0 registered voters so its Turnout cell shows em-dash
  // total still has valid registered voters (0+400=400) so total turnout is 12.5%, not em-dash
  const dashes = within(grid).getAllByText('—');
  expect(dashes).toHaveLength(1); // only precinct-1 Turnout
});

test('renders without errors when all registered voter counts are 0', () => {
  render(
    <VoterTurnoutReport
      electionDefinition={electionDefinition}
      electionPackageHash={ELECTION_PACKAGE_HASH}
      isOfficial={false}
      isTest={false}
      cardCountsList={[
        generateCardCounts('precinct-1', 200),
        generateCardCounts('precinct-2', 100),
      ]}
      registeredVoterCounts={{
        'precinct-1': { total: 0 },
        'precinct-2': { total: 0 },
      }}
      generatedAtTime={GENERATED_AT}
    />
  );

  const grid = screen.getByTestId('turnout-grid');
  // All registered voters values are 0 — every Turnout cell (including the total) shows em-dash
  const row1 = getRow(grid, 'Precinct 1');
  expect(row1.rvCell).toHaveTextContent('0');
  expect(row1.turnoutCell).toHaveTextContent('—');

  const row2 = getRow(grid, 'Precinct 2');
  expect(row2.rvCell).toHaveTextContent('0');
  expect(row2.turnoutCell).toHaveTextContent('—');

  const totalRow = getRow(grid, 'Total');
  expect(totalRow.rvCell).toHaveTextContent('0');
  expect(totalRow.turnoutCell).toHaveTextContent('—');
});

test('prefixes title with Unofficial when isOfficial is false', () => {
  render(
    <VoterTurnoutReport
      electionDefinition={electionDefinition}
      electionPackageHash={ELECTION_PACKAGE_HASH}
      isOfficial={false}
      isTest={false}
      cardCountsList={[]}
      registeredVoterCounts={{
        'precinct-1': { total: 100 },
        'precinct-2': { total: 200 },
      }}
      generatedAtTime={GENERATED_AT}
    />
  );

  screen.getByText('Unofficial Voter Turnout Report');
});

test('prefixes title with Official when isOfficial is true', () => {
  render(
    <VoterTurnoutReport
      electionDefinition={electionDefinition}
      electionPackageHash={ELECTION_PACKAGE_HASH}
      isOfficial
      isTest={false}
      cardCountsList={[]}
      registeredVoterCounts={{
        'precinct-1': { total: 100 },
        'precinct-2': { total: 200 },
      }}
      generatedAtTime={GENERATED_AT}
    />
  );

  screen.getByText('Official Voter Turnout Report');
});

test('renders test mode banner when isTest is true', () => {
  render(
    <VoterTurnoutReport
      electionDefinition={electionDefinition}
      electionPackageHash={ELECTION_PACKAGE_HASH}
      isOfficial={false}
      isTest
      cardCountsList={[]}
      registeredVoterCounts={{
        'precinct-1': { total: 100 },
        'precinct-2': { total: 200 },
      }}
      generatedAtTime={GENERATED_AT}
    />
  );

  screen.getByText('Test Report');
});

test.each([
  { includeSignatureLines: false, expectedCount: 0 },
  { includeSignatureLines: true, expectedCount: 1 },
])(
  'signature lines when includeSignatureLines is $includeSignatureLines',
  ({ includeSignatureLines, expectedCount }) => {
    render(
      <VoterTurnoutReport
        electionDefinition={electionDefinition}
        electionPackageHash={ELECTION_PACKAGE_HASH}
        isOfficial={false}
        isTest={false}
        cardCountsList={[]}
        registeredVoterCounts={{
          'precinct-1': { total: 100 },
          'precinct-2': { total: 200 },
        }}
        generatedAtTime={GENERATED_AT}
        includeSignatureLines={includeSignatureLines}
      />
    );

    expect(screen.queryAllByText(CERTIFICATION_SIGNATURES_LABEL)).toHaveLength(
      expectedCount
    );
  }
);

function getRows(grid: HTMLElement): Array<Array<string | null>> {
  return iter(grid.children)
    .map((cell) => cell.textContent)
    .chunks(4)
    .toArray();
}

function generatePartyCardCounts(
  precinctId: string,
  partyId: string | Tabulation.NoPartyId | undefined,
  bmd: number
): Tabulation.GroupOf<Tabulation.CardCounts> {
  return { precinctId, partyId, bmd: [bmd], hmpb: [] };
}

const HEADER_ROW = ['Precinct', 'Ballots Cast', 'Registered Voters', 'Turnout'];

test('breaks each row out by party, with nonpartisan registered voters but no nonpartisan ballots', () => {
  render(
    <VoterTurnoutReport
      electionDefinition={electionDefinition}
      electionPackageHash={ELECTION_PACKAGE_HASH}
      isOfficial={false}
      isTest={false}
      cardCountsList={[
        generatePartyCardCounts('precinct-1', '0', 3),
        generatePartyCardCounts('precinct-1', '1', 2),
        generatePartyCardCounts('precinct-2', '0', 1),
      ]}
      registeredVoterCounts={{
        'precinct-1': { total: 12, byParty: { 0: 5, 1: 4 }, nonpartisan: 3 },
        'precinct-2': { total: 6, byParty: { 0: 2, 1: 2 }, nonpartisan: 2 },
      }}
      breakOutByParty
      generatedAtTime={GENERATED_AT}
    />
  );

  expect(getRows(screen.getByTestId('turnout-grid'))).toEqual([
    HEADER_ROW,
    ['Precinct 1', '5', '12', '41.7%'],
    ['Mammal', '3', '5', '60.0%'],
    ['Fish', '2', '4', '50.0%'],
    ['Nonpartisan', '—', '3', '—'],
    ['Precinct 2', '1', '6', '16.7%'],
    ['Mammal', '1', '2', '50.0%'],
    ['Fish', '0', '2', '0.0%'],
    ['Nonpartisan', '—', '2', '—'],
    ['Total', '6', '18', '33.3%'],
    ['Mammal', '4', '7', '57.1%'],
    ['Fish', '2', '6', '33.3%'],
    ['Nonpartisan', '—', '5', '—'],
  ]);
});

test('counts nonpartisan ballots when the election has a nonpartisan ballot style', () => {
  const { election } = electionDefinition;
  const nonpartisanElectionDefinition: ElectionDefinition = {
    ...electionDefinition,
    election: {
      ...election,
      ballotStyles: [
        ...election.ballotStyles,
        { ...election.ballotStyles[0]!, id: 'NP', partyId: undefined },
      ],
    },
  };
  render(
    <VoterTurnoutReport
      electionDefinition={nonpartisanElectionDefinition}
      electionPackageHash={ELECTION_PACKAGE_HASH}
      isOfficial={false}
      isTest={false}
      cardCountsList={[
        generatePartyCardCounts('precinct-1', '0', 3),
        generatePartyCardCounts('precinct-1', undefined, 2),
        generatePartyCardCounts('precinct-1', Tabulation.NO_PARTY_ID, 1),
      ]}
      registeredVoterCounts={{
        'precinct-1': { total: 3, byParty: { 0: 2 }, nonpartisan: 1 },
        'precinct-2': { total: 4, byParty: { 0: 2, 1: 2 } },
      }}
      breakOutByParty
      generatedAtTime={GENERATED_AT}
    />
  );

  expect(getRows(screen.getByTestId('turnout-grid'))).toEqual([
    HEADER_ROW,
    ['Precinct 1', '6', '3', '200.0%'],
    ['Mammal', '3', '2', '150.0%'],
    ['Fish', '0', '0', '—'],
    ['Nonpartisan', '3', '1', '300.0%'],
    ['Precinct 2', '0', '4', '0.0%'],
    ['Mammal', '0', '2', '0.0%'],
    ['Fish', '0', '2', '0.0%'],
    ['Nonpartisan', '0', '0', '—'],
    ['Total', '6', '7', '85.7%'],
    ['Mammal', '3', '4', '75.0%'],
    ['Fish', '0', '2', '0.0%'],
    ['Nonpartisan', '3', '1', '300.0%'],
  ]);
});

test('has no nonpartisan row without nonpartisan registered voter counts', () => {
  render(
    <VoterTurnoutReport
      electionDefinition={electionDefinition}
      electionPackageHash={ELECTION_PACKAGE_HASH}
      isOfficial={false}
      isTest={false}
      cardCountsList={[generatePartyCardCounts('precinct-1', '1', 2)]}
      registeredVoterCounts={{
        'precinct-1': { total: 4, byParty: { 0: 2, 1: 2 } },
        'precinct-2': { total: 4, byParty: { 0: 2, 1: 2 } },
      }}
      breakOutByParty
      generatedAtTime={GENERATED_AT}
    />
  );

  expect(getRows(screen.getByTestId('turnout-grid'))).toEqual([
    HEADER_ROW,
    ['Precinct 1', '2', '4', '50.0%'],
    ['Mammal', '0', '2', '0.0%'],
    ['Fish', '2', '2', '100.0%'],
    ['Precinct 2', '0', '4', '0.0%'],
    ['Mammal', '0', '2', '0.0%'],
    ['Fish', '0', '2', '0.0%'],
    ['Total', '2', '8', '25.0%'],
    ['Mammal', '0', '4', '0.0%'],
    ['Fish', '2', '4', '50.0%'],
  ]);
});
