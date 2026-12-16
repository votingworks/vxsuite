import { describe, expect, test } from 'vitest';
import {
  electionFamousNames2021Fixtures,
  electionTwoPartyPrimaryFixtures,
} from '@votingworks/fixtures';
import type {
  BallotStyle,
  BallotStyleGroupId,
  District,
  Election,
  Party,
} from '@votingworks/types';
import { render, screen } from '../../test/react_testing_library.tsx';
import { CustomFilterSummary } from './custom_filter_summary.tsx';
import { mockScannerBatches } from '../../test/fixtures.ts';

const electionDefinition =
  electionFamousNames2021Fixtures.readElectionDefinition();

test('precinct filter', () => {
  render(
    <CustomFilterSummary
      electionDefinition={electionDefinition}
      scannerBatches={mockScannerBatches}
      filter={{ precinctIds: ['23'] }}
    />
  );
  expect(screen.getByTestId('custom-filter-summary').textContent).toEqual(
    'Precinct: North Lincoln'
  );
});

test('voting method filter', () => {
  render(
    <CustomFilterSummary
      electionDefinition={electionDefinition}
      scannerBatches={mockScannerBatches}
      filter={{ votingMethods: ['absentee'] }}
    />
  );
  expect(screen.getByTestId('custom-filter-summary').textContent).toEqual(
    'Voting Method: Absentee'
  );
});

test('scanner filter', () => {
  render(
    <CustomFilterSummary
      electionDefinition={electionDefinition}
      scannerBatches={mockScannerBatches}
      filter={{ scannerIds: ['VX-00-000'] }}
    />
  );
  expect(screen.getByTestId('custom-filter-summary').textContent).toEqual(
    'Scanner: VX-00-000'
  );
});

test('batch filter', () => {
  const batch = mockScannerBatches[1]!;
  render(
    <CustomFilterSummary
      electionDefinition={electionDefinition}
      scannerBatches={mockScannerBatches}
      filter={{ batchIds: [batch.batchId] }}
    />
  );
  expect(screen.getByTestId('custom-filter-summary').textContent).toEqual(
    `Batch: ${batch.label}`
  );
});

test('adjudication status filter', () => {
  const { unmount } = render(
    <CustomFilterSummary
      electionDefinition={electionDefinition}
      scannerBatches={mockScannerBatches}
      filter={{ adjudicationFlags: ['isBlank'] }}
    />
  );
  expect(screen.getByTestId('custom-filter-summary').textContent).toEqual(
    'Adjudication Status: Blank Ballot'
  );
  unmount();

  render(
    <CustomFilterSummary
      electionDefinition={electionDefinition}
      scannerBatches={mockScannerBatches}
      filter={{ adjudicationFlags: ['hasWriteIn', 'hasOvervote'] }}
    />
  );
  expect(screen.getByTestId('custom-filter-summary').textContent).toEqual(
    'Adjudication Statuses: Write-In, Overvote'
  );
});

test('reporting status filter', () => {
  render(
    <CustomFilterSummary
      electionDefinition={electionDefinition}
      scannerBatches={mockScannerBatches}
      filter={{ reportingStatus: 'notCounted' }}
    />
  );
  expect(screen.getByTestId('custom-filter-summary').textContent).toEqual(
    'Reporting Status: Not Counted'
  );
});

test('district filter', () => {
  render(
    <CustomFilterSummary
      electionDefinition={electionDefinition}
      scannerBatches={mockScannerBatches}
      filter={{ districtIds: ['district-1'] }}
    />
  );
  expect(screen.getByTestId('custom-filter-summary').textContent).toEqual(
    'District: City of Lincoln'
  );
});

test('polling place filter', () => {
  render(
    <CustomFilterSummary
      electionDefinition={electionDefinition}
      scannerBatches={mockScannerBatches}
      filter={{ pollingPlaceIds: ['23-polling-place'] }}
    />
  );
  expect(screen.getByTestId('custom-filter-summary').textContent).toEqual(
    'Polling Place: North Lincoln'
  );
});

test('multiple polling place filter', () => {
  render(
    <CustomFilterSummary
      electionDefinition={electionDefinition}
      scannerBatches={mockScannerBatches}
      filter={{ pollingPlaceIds: ['23-polling-place', 'central-scanning'] }}
    />
  );
  expect(screen.getByTestId('custom-filter-summary').textContent).toEqual(
    'Polling Places: North Lincoln, Central Scanning'
  );
});

test('party filter', () => {
  const electionTwoPartyPrimaryDefinition =
    electionTwoPartyPrimaryFixtures.readElectionDefinition();
  const party = electionTwoPartyPrimaryDefinition.election.parties[0]!;
  render(
    <CustomFilterSummary
      electionDefinition={electionTwoPartyPrimaryDefinition}
      scannerBatches={mockScannerBatches}
      filter={{ partyIds: [party.id] }}
    />
  );
  expect(screen.getByTestId('custom-filter-summary').textContent).toEqual(
    `Party: ${party.fullName}`
  );
});

test('complex filter', () => {
  render(
    <CustomFilterSummary
      electionDefinition={electionDefinition}
      scannerBatches={mockScannerBatches}
      filter={{
        precinctIds: ['23'],
        ballotStyleGroupIds: ['1-4'] as BallotStyleGroupId[],
        votingMethods: ['absentee'],
      }}
    />
  );
  expect(screen.getByTestId('custom-filter-summary').textContent).toEqual(
    [
      'Voting Method: Absentee',
      'Precinct: North Lincoln',
      'Ballot Style: City of Lincoln',
    ].join('')
  );
});

describe('ballot style filter', () => {
  const districts: District[] = [
    { id: 'd1', name: 'District 1' },
    { id: 'd2', name: 'District 2' },
    { id: 'd3', name: 'District 3' },
  ];

  const parties: Party[] = [
    { id: 'p1', abbrev: '1', fullName: 'Party 1', name: 'P1' },
    { id: 'p2', abbrev: '2', fullName: 'Party 2', name: 'P2' },
    { id: 'p3', abbrev: '3', fullName: 'Party 3', name: 'P3' },
  ];

  test('general election', () => {
    const election = mockElection({
      ballotStyles: [
        mockStyle({ districts: ['d1', 'd2'], groupId: '1' }),
        mockStyle({ districts: ['d3'], groupId: '2' }),
      ],
      districts,
      parties,
      type: 'general',
    });
    expect(labelForFirstBallotStyle(election)).toEqual(
      'Ballot Style: District 1, District 2'
    );
  });

  test('combined primary', () => {
    const election = mockElection({
      ballotStyles: [
        mockStyle({ districts: ['d1', 'd2'], groupId: '1' }),
        mockStyle({ districts: ['d3'], groupId: '2', partyId: 'p1' }),
      ],
      districts,
      parties,
      primaryType: 'combined',
      type: 'primary',
    });
    expect(labelForFirstBallotStyle(election)).toEqual(
      'Ballot Style: District 1, District 2'
    );
  });

  test('closed primary - partisan ballot', () => {
    const election = mockElection({
      ballotStyles: [
        mockStyle({ districts: ['d1', 'd2'], groupId: '1', partyId: 'p1' }),
        mockStyle({ districts: ['d3'], groupId: '2' }),
      ],
      districts,
      parties,
      type: 'primary',
      primaryType: 'closed',
    });
    expect(labelForFirstBallotStyle(election)).toEqual(
      'Ballot Style: District 1, District 2 - P1'
    );
  });

  test('closed primary - nonpartisan ballot', () => {
    const election = mockElection({
      ballotStyles: [
        mockStyle({ districts: ['d3'], groupId: '2' }),
        mockStyle({ districts: ['d1', 'd2'], groupId: '1', partyId: 'p1' }),
      ],
      districts,
      parties,
      type: 'primary',
      primaryType: 'closed',
    });
    expect(labelForFirstBallotStyle(election)).toEqual(
      'Ballot Style: District 3 - Nonpartisan'
    );
  });

  function labelForFirstBallotStyle(election: Election) {
    render(
      <CustomFilterSummary
        electionDefinition={{ ballotHash: 'irrelevant', election }}
        scannerBatches={mockScannerBatches}
        filter={{ ballotStyleGroupIds: [election.ballotStyles[0]!.groupId] }}
      />
    );

    return screen.getByTestId('custom-filter-summary').textContent;
  }

  function mockStyle(bs: {
    districts: string[];
    groupId: string;
    partyId?: string;
  }): BallotStyle {
    return { ...bs, id: `${bs.groupId}_en`, languages: ['en'], precincts: [] };
  }
});

function mockElection(partial: Partial<Election>) {
  return partial as Election;
}
