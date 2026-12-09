import { expect, test } from 'vitest';
import type { Party, Precinct } from '@votingworks/types';
import {
  hasOnlyElectionParties,
  registeredVoterCountsMatchPrecinct,
} from './registered_voter_count_parties.ts';

const parties: Party[] = [
  { id: 'party-1', name: 'Party 1', fullName: 'Party 1', abbrev: '1' },
  { id: 'party-2', name: 'Party 2', fullName: 'Party 2', abbrev: '2' },
];

test('accepts counts without party breakdowns', () => {
  expect(hasOnlyElectionParties({ total: 10 }, [])).toEqual(true);
  expect(
    hasOnlyElectionParties({ splits: { 'split-1': { total: 10 } } }, [])
  ).toEqual(true);
});

test('accepts breakdowns with only election parties', () => {
  expect(
    hasOnlyElectionParties(
      { total: 10, byParty: { 'party-1': 4, 'party-2': 1 }, nonpartisan: 5 },
      parties
    )
  ).toEqual(true);
  expect(
    hasOnlyElectionParties(
      {
        splits: {
          'split-1': { total: 4, byParty: { 'party-1': 4 } },
          'split-2': { total: 6 },
        },
      },
      parties
    )
  ).toEqual(true);
});

test('rejects breakdowns with a party not in the election', () => {
  expect(
    hasOnlyElectionParties(
      { total: 10, byParty: { 'party-1': 4, 'party-3': 6 } },
      parties
    )
  ).toEqual(false);
  expect(
    hasOnlyElectionParties(
      {
        splits: {
          'split-1': { total: 4, byParty: { 'party-1': 4 } },
          'split-2': { total: 6, byParty: { 'party-3': 6 } },
        },
      },
      parties
    )
  ).toEqual(false);
});

test('registered voter counts match a precinct without splits', () => {
  const precinct: Precinct = { id: 'precinct-1', name: 'P1', districtIds: [] };
  expect(registeredVoterCountsMatchPrecinct(precinct, { total: 10 })).toEqual(
    true
  );
  expect(
    registeredVoterCountsMatchPrecinct(precinct, {
      splits: { 'split-1': { total: 10 } },
    })
  ).toEqual(false);
});

test('registered voter counts match a precinct with splits', () => {
  const precinct: Precinct = {
    id: 'precinct-1',
    name: 'P1',
    splits: [
      { id: 'split-1', name: 'S1', districtIds: [] },
      { id: 'split-2', name: 'S2', districtIds: [] },
    ],
  };
  expect(
    registeredVoterCountsMatchPrecinct(precinct, {
      splits: { 'split-1': { total: 10 } },
    })
  ).toEqual(true);
  expect(registeredVoterCountsMatchPrecinct(precinct, { total: 10 })).toEqual(
    false
  );
  expect(
    registeredVoterCountsMatchPrecinct(precinct, {
      splits: { 'split-unknown': { total: 10 } },
    })
  ).toEqual(false);
});
