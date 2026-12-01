import { expect, test } from 'vitest';
import {
  electionFamousNames2021Fixtures,
  electionTwoPartyPrimaryFixtures,
} from '@votingworks/fixtures';
import type { BallotStyleGroupId } from '@votingworks/types';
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

test('ballot style filter', () => {
  render(
    <CustomFilterSummary
      electionDefinition={electionDefinition}
      scannerBatches={mockScannerBatches}
      filter={{ ballotStyleGroupIds: ['1-1'] as BallotStyleGroupId[] }}
    />
  );
  expect(screen.getByTestId('custom-filter-summary').textContent).toEqual(
    'Ballot Style: City of Lincoln'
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
