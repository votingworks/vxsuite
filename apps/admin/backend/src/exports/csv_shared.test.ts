import { expect, test } from 'vitest';
import type { Tabulation } from '@votingworks/types';
import {
  type CsvMetadataStructure,
  determineCsvMetadataStructure,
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
