import { expect, test } from 'vitest';
import { err, ok } from '@votingworks/basics';
import {
  electionCombinedBallotPrimaryFixtures,
  readElectionGeneralDefinition,
  readElectionTwoPartyPrimaryDefinition,
} from '@votingworks/fixtures';
import {
  type Admin,
  type BallotStyleGroupId,
  Tabulation,
} from '@votingworks/types';
import { generateTitleForReport } from './titles.ts';
import type { ScannerBatch } from '../types.ts';

const electionTwoPartyPrimaryDefinition =
  readElectionTwoPartyPrimaryDefinition();

const MOCK_SCANNER_BATCHES: ScannerBatch[] = [
  {
    batchId: '12345678-0000-0000-0000-000000000000',
    scannerId: 'VX-00-001',
    label: 'Batch 1',
    electionId: 'id',
    pollingPlaceId: 'polling-place-1',
    startedAt: '2024-11-05T08:00:00.000Z',
  },
  {
    batchId: '23456789-0000-0000-0000-000000000000',
    scannerId: 'VX-00-001',
    label: 'Batch 2',
    electionId: 'id',
    pollingPlaceId: 'polling-place-1',
    startedAt: '2024-11-05T09:00:00.000Z',
  },
  {
    batchId: '34567890-0000-0000-0000-000000000000',
    scannerId: 'VX-00-002',
    label: 'Batch 3',
    electionId: 'id',
    pollingPlaceId: 'polling-place-1',
    startedAt: '2024-11-05T10:00:00.000Z',
  },
];

test('generateTitleForReport', () => {
  const electionDefinition = electionTwoPartyPrimaryDefinition;
  const unsupportedFilters: Admin.FrontendReportingFilter[] = [
    {
      precinctIds: ['precinct-1', 'precinct-2'],
    },
    {
      ballotStyleGroupIds: ['1M', '2F'] as BallotStyleGroupId[],
    },
    {
      batchIds: ['1', '2'],
    },
    {
      scannerIds: ['1', '2'],
    },
    {
      votingMethods: ['absentee', 'precinct'],
    },
    {
      partyIds: ['0', '1'],
    },
    {
      partyIds: ['0', Tabulation.NO_PARTY_ID],
    },
    {
      precinctIds: ['precinct-1'],
      votingMethods: ['absentee'],
    },
    {
      precinctIds: ['precinct-1'],
      ballotStyleGroupIds: ['1M'] as BallotStyleGroupId[],
      batchIds: ['12345678-0000-0000-0000-000000000000'],
    },
    {
      scannerIds: ['VX-00-001'],
      votingMethods: ['absentee'],
      partyIds: ['1'],
    },
    {
      votingMethods: ['absentee'],
      adjudicationFlags: ['isBlank'],
    },
    {
      ballotStyleGroupIds: ['1M'] as BallotStyleGroupId[],
    },
    {
      pollingPlaceIds: ['precinct-1-polling-place', 'precinct-2-polling-place'],
    },
    {
      pollingPlaceIds: ['precinct-1-polling-place'],
      votingMethods: ['absentee'],
    },
  ];

  for (const filter of unsupportedFilters) {
    expect(
      generateTitleForReport({
        filter,
        electionDefinition,
        scannerBatches: MOCK_SCANNER_BATCHES,
        reportType: 'Tally',
      })
    ).toEqual(err('title-not-supported'));
  }

  const supportedFilters: Array<
    [filter: Admin.FrontendReportingFilter, title: string]
  > = [
    [{}, 'Tally Report'],
    [
      {
        precinctIds: ['precinct-1'],
      },
      'Tally Report • Precinct 1',
    ],
    [
      {
        votingMethods: ['absentee'],
      },
      'Tally Report • Absentee Ballots',
    ],
    [
      {
        partyIds: ['0'],
      },
      'Tally Report • Mammal Party',
    ],
    [
      {
        partyIds: [Tabulation.NO_PARTY_ID],
      },
      'Tally Report • No Party',
    ],
    [
      {
        batchIds: ['12345678-0000-0000-0000-000000000000'],
      },
      'Tally Report • Scanner VX-00-001, Batch 1',
    ],
    [
      {
        scannerIds: ['VX-00-001'],
      },
      'Tally Report • Scanner VX-00-001',
    ],
    [
      {
        districtIds: ['district-1'],
      },
      'Tally Report • District 1',
    ],
    [
      {
        batchIds: [Tabulation.MANUAL_BATCH_ID],
      },
      'Tally Report • Manual Tallies',
    ],
    [
      {
        scannerIds: [Tabulation.MANUAL_SCANNER_ID],
      },
      'Tally Report • Manual Tallies',
    ],
  ];

  for (const [filter, title] of supportedFilters) {
    expect(
      generateTitleForReport({
        filter,
        electionDefinition,
        scannerBatches: MOCK_SCANNER_BATCHES,
        reportType: 'Tally',
      })
    ).toEqual(ok(title));
  }

  // uses an election whose polling place names differ from its precinct names,
  // so the title is unambiguously derived from the polling place
  expect(
    generateTitleForReport({
      filter: { pollingPlaceIds: ['23-polling-place'] },
      electionDefinition: readElectionGeneralDefinition(),
      scannerBatches: MOCK_SCANNER_BATCHES,
      reportType: 'Tally',
    })
  ).toEqual(ok('Tally Report • Center Springfield'));

  expect(
    generateTitleForReport({
      filter: { pollingPlaceIds: [Tabulation.MANUAL_POLLING_PLACE_ID] },
      electionDefinition: readElectionGeneralDefinition(),
      scannerBatches: MOCK_SCANNER_BATCHES,
      reportType: 'Tally',
    })
  ).toEqual(ok('Tally Report • Manual Tallies'));

  const ballotCountFilters: Array<
    [filter: Admin.FrontendReportingFilter, title: string]
  > = [
    [{}, 'Ballot Count Report'],
    [
      {
        adjudicationFlags: ['isBlank'],
      },
      'Ballot Count Report • Blank Ballots',
    ],
    [
      {
        adjudicationFlags: ['hasOvervote'],
      },
      'Ballot Count Report • Ballots With Overvotes',
    ],
    [
      {
        adjudicationFlags: ['hasUndervote'],
      },
      'Ballot Count Report • Ballots With Undervotes',
    ],
    [
      {
        adjudicationFlags: ['hasWriteIn'],
      },
      'Ballot Count Report • Ballots With Write-Ins',
    ],
    [
      {
        adjudicationFlags: ['hasMarginalMark'],
      },
      'Ballot Count Report • Ballots With Marginal Marks',
    ],
    [
      {
        adjudicationFlags: ['hasCrossoverVote'],
      },
      'Ballot Count Report • Ballots With Crossover Votes',
    ],
    [{ reportingStatus: 'counted' }, 'Ballot Count Report • Counted Ballots'],
    [
      { reportingStatus: 'notCounted' },
      'Ballot Count Report • Ballots Not Counted',
    ],
  ];

  for (const [filter, title] of ballotCountFilters) {
    expect(
      generateTitleForReport({
        filter,
        electionDefinition,
        scannerBatches: MOCK_SCANNER_BATCHES,
        reportType: 'Ballot Count',
      })
    ).toEqual(ok(title));
  }

  const combinedBallotPrimaryElectionDefinition =
    electionCombinedBallotPrimaryFixtures.readElectionDefinition();
  expect(
    generateTitleForReport({
      filter: { partyIds: [Tabulation.NO_PARTY_ID] },
      electionDefinition: combinedBallotPrimaryElectionDefinition,
      scannerBatches: MOCK_SCANNER_BATCHES,
      reportType: 'Ballot Count',
    })
  ).toEqual(ok('Ballot Count Report • No Party'));
  expect(
    generateTitleForReport({
      filter: { partyIds: ['democratic-party'] },
      electionDefinition: combinedBallotPrimaryElectionDefinition,
      scannerBatches: MOCK_SCANNER_BATCHES,
      reportType: 'Ballot Count',
    })
  ).toEqual(ok('Ballot Count Report • Democratic Party'));
});
