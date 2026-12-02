import { expect, test } from 'vitest';
import {
  buildRegisteredVoterCount,
  groupPartyRegisteredVoterCounts,
  toPartyRegisteredVoterCountRows,
} from './registered_voter_count_rows.ts';

test('toPartyRegisteredVoterCountRows', () => {
  expect(toPartyRegisteredVoterCountRows('precinct-1', { total: 10 })).toEqual(
    []
  );
  expect(
    toPartyRegisteredVoterCountRows('precinct-1', { total: 0, byParty: {} })
  ).toEqual([]);
  expect(
    toPartyRegisteredVoterCountRows('precinct-1', {
      total: 10,
      byParty: { 'party-1': 3, 'party-2': 2 },
      nonpartisan: 5,
    })
  ).toEqual([
    { id: 'precinct-1', partyId: 'party-1', count: 3 },
    { id: 'precinct-1', partyId: 'party-2', count: 2 },
    { id: 'precinct-1', partyId: null, count: 5 },
  ]);
});

test('groupPartyRegisteredVoterCounts', () => {
  expect(groupPartyRegisteredVoterCounts([])).toEqual(new Map());
  expect(
    groupPartyRegisteredVoterCounts([
      { id: 'precinct-1', partyId: 'party-1', count: 3 },
      { id: 'split-1', partyId: null, count: 4 },
      { id: 'precinct-1', partyId: null, count: 5 },
      { id: 'precinct-1', partyId: 'party-2', count: 2 },
    ])
  ).toEqual(
    new Map([
      [
        'precinct-1',
        { byParty: { 'party-1': 3, 'party-2': 2 }, nonpartisan: 5 },
      ],
      ['split-1', { byParty: {}, nonpartisan: 4 }],
    ])
  );
});

test('buildRegisteredVoterCount', () => {
  expect(buildRegisteredVoterCount(10, false)).toEqual({ total: 10 });
  expect(
    buildRegisteredVoterCount(10, false, { byParty: { 'party-1': 10 } })
  ).toEqual({ total: 10 });
  expect(buildRegisteredVoterCount(0, true)).toEqual({
    total: 0,
    byParty: {},
  });
  expect(
    buildRegisteredVoterCount(10, true, {
      byParty: { 'party-1': 5 },
      nonpartisan: 5,
    })
  ).toEqual({ total: 10, byParty: { 'party-1': 5 }, nonpartisan: 5 });
});
