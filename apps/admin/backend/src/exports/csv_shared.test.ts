import { expect, test } from 'vitest';
import { Tabulation, type BallotStyle } from '@votingworks/types';
import { getBallotStyleIdPartyIdLookup } from '@votingworks/utils';
import { electionTwoPartyPrimaryFixtures } from '@votingworks/fixtures';
import { createElectionDefinition } from '@votingworks/test-utils';
import {
  type CsvMetadataStructure,
  determineCsvMetadataStructure,
  generateCsvMetadataHeaders,
  getCsvMetadataRowValues,
} from './csv_shared.ts';

const ALL: CsvMetadataStructure = {
  precinct: 'all',
  ballotStyle: 'all',
  party: 'all',
  votingMethod: 'all',
  reportingStatus: 'all',
  pollingPlace: 'all',
  scanner: 'all',
  batch: 'all',
};

// A filter dimension reduced to no values selects no ballots. It must not be
// treated as "single", since there is no lone value to report, and must not be
// treated as "all", which would mean the dimension is unfiltered.
test('determineCsvMetadataStructure - empty filter values are not single', () => {
  const dimensions: Array<
    [keyof Tabulation.Filter, keyof CsvMetadataStructure]
  > = [
    ['precinctIds', 'precinct'],
    ['ballotStyleGroupIds', 'ballotStyle'],
    ['partyIds', 'party'],
    ['votingMethods', 'votingMethod'],
    ['pollingPlaceIds', 'pollingPlace'],
    ['scannerIds', 'scanner'],
    ['batchIds', 'batch'],
  ];

  for (const [filterKey, structureKey] of dimensions) {
    const structure = determineCsvMetadataStructure({
      filter: { [filterKey]: [] },
      groupBy: {},
    });
    expect(structure).toEqual({ ...ALL, [structureKey]: 'multi' });
  }
});

test('getCsvMetadataRowValues - nonpartisan ballot in closed primary', () => {
  const { electionDefinition, nonPartisanBallotStyle } =
    closedPrimaryWithNonPartisanBallot();

  const { election } = electionDefinition;
  const partyIdLookup = getBallotStyleIdPartyIdLookup(election);

  const metadataStructure: CsvMetadataStructure = {
    ...ALL,
    ballotStyle: 'single',
  };

  expect(generateCsvMetadataHeaders({ election, metadataStructure })).toEqual([
    'Party',
    'Party ID',
    'Ballot Style ID',
  ]);

  expect(
    getCsvMetadataRowValues({
      filter: { ballotStyleGroupIds: [nonPartisanBallotStyle.groupId] },
      metadataStructure,
      electionDefinition,
      batchLookup: {},
      partyIdLookup,
    })
  ).toEqual(['No Party', '', nonPartisanBallotStyle.groupId]);
});

test('getCsvMetadataRowValues - multi-party structure for closed primary with nonpartisan ballot', () => {
  const { electionDefinition } = closedPrimaryWithNonPartisanBallot();
  const { election } = electionDefinition;
  const firstParty = election.parties[0]!;
  const partyIdLookup = getBallotStyleIdPartyIdLookup(election);

  const metadataStructure: CsvMetadataStructure = { ...ALL, party: 'multi' };
  expect(generateCsvMetadataHeaders({ election, metadataStructure })).toEqual([
    'Included Parties',
  ]);

  expect(
    getCsvMetadataRowValues({
      filter: { partyIds: [firstParty.id, Tabulation.NO_PARTY_ID] },
      metadataStructure,
      electionDefinition,
      batchLookup: {},
      partyIdLookup,
    })
  ).toEqual([`${firstParty.name}, No Party`]);
});

function closedPrimaryWithNonPartisanBallot() {
  const baseElection = electionTwoPartyPrimaryFixtures.readElection();

  const nonPartisanBallotStyle: BallotStyle = {
    ...baseElection.ballotStyles[0]!,
    id: '1-NP_en',
    groupId: '1-NP',
    languages: ['en'],
    partyId: undefined,
  };

  const electionDefinition = createElectionDefinition({
    ...baseElection,
    ballotStyles: [...baseElection.ballotStyles, nonPartisanBallotStyle],
    primaryType: 'closed',
  });

  return { electionDefinition, nonPartisanBallotStyle };
}
