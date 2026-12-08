import { expect, test } from 'vitest';
import {
  electionGeneralFixtures,
  electionPrimaryPrecinctSplitsFixtures,
} from '@votingworks/fixtures';
import type { Election, Party } from '@votingworks/types';
import {
  getRegisteredVoterCountParties,
  hasValidRegisteredVoterCountParties,
  validateRegisteredVoterCountBreakdowns,
} from './registered_voter_counts.ts';

const election = electionPrimaryPrecinctSplitsFixtures.readElection();
const electionGeneral = electionGeneralFixtures.readElection();
const generalPrecinctId = electionGeneral.precincts[0]!.id;

const electionWithoutParty1InPrecinctC1W2: Election = {
  ...election,
  ballotStyles: election.ballotStyles.map((ballotStyle) =>
    ballotStyle.partyId === '1'
      ? {
          ...ballotStyle,
          precincts: ballotStyle.precincts.filter(
            (precinctId) => precinctId !== 'precinct-c1-w2'
          ),
        }
      : ballotStyle
  ),
};

const partyWithoutBallotStyle: Party = {
  id: 'party-without-ballot-style',
  name: 'Other',
  fullName: 'Other Party',
  abbrev: 'O',
};
const electionWithPartyWithoutBallotStyle: Election = {
  ...election,
  parties: [...election.parties, partyWithoutBallotStyle],
};
const electionCombinedPrimary: Election = {
  ...electionWithPartyWithoutBallotStyle,
  primaryType: 'combined',
  ballotStyles: election.ballotStyles.map(
    ({ partyId: _partyId, ...ballotStyle }) => ballotStyle
  ),
};

test('getRegisteredVoterCountParties lists the parties with a ballot style', () => {
  expect(
    getRegisteredVoterCountParties(electionWithPartyWithoutBallotStyle)
  ).toEqual(election.parties);
  expect(getRegisteredVoterCountParties(electionGeneral)).toEqual([]);
});

test('getRegisteredVoterCountParties lists every party in a combined ballot primary', () => {
  expect(getRegisteredVoterCountParties(electionCombinedPrimary)).toEqual(
    electionWithPartyWithoutBallotStyle.parties
  );
});

test('accepts counts without party breakdowns', () => {
  expect(
    hasValidRegisteredVoterCountParties(election, {
      'precinct-c1-w1-1': { total: 100 },
      'precinct-c1-w1-2': { total: 100 },
      'precinct-c2': { splits: { 'precinct-c2-split-1': { total: 100 } } },
    })
  ).toEqual(true);
});

test('accepts breakdowns with every ballot-style party', () => {
  expect(
    hasValidRegisteredVoterCountParties(election, {
      'precinct-c1-w1-1': {
        total: 35,
        byParty: { 0: 10, 1: 20 },
        nonpartisan: 5,
      },
      'precinct-c2': {
        splits: {
          'precinct-c2-split-1': { total: 30, byParty: { 0: 0, 1: 30 } },
          'precinct-c2-split-2': { total: 100 },
        },
      },
    })
  ).toEqual(true);
});

test('rejects breakdowns missing a ballot-style party', () => {
  expect(
    hasValidRegisteredVoterCountParties(election, {
      'precinct-c1-w1-1': { total: 10, byParty: { 0: 10 } },
    })
  ).toEqual(false);
  expect(
    hasValidRegisteredVoterCountParties(election, {
      'precinct-c2': {
        splits: { 'precinct-c2-split-2': { total: 10, byParty: { 1: 10 } } },
      },
    })
  ).toEqual(false);
});

test('requires a party with a ballot style elsewhere in the election, even where it has none', () => {
  expect(
    hasValidRegisteredVoterCountParties(electionWithoutParty1InPrecinctC1W2, {
      'precinct-c1-w2': { total: 10, byParty: { 0: 10 } },
    })
  ).toEqual(false);
  expect(
    hasValidRegisteredVoterCountParties(electionWithoutParty1InPrecinctC1W2, {
      'precinct-c1-w2': { total: 30, byParty: { 0: 10, 1: 20 } },
    })
  ).toEqual(true);
});

test('does not require a party with no ballot style in the election', () => {
  expect(
    hasValidRegisteredVoterCountParties(electionWithPartyWithoutBallotStyle, {
      'precinct-c1-w1-1': { total: 30, byParty: { 0: 10, 1: 20 } },
    })
  ).toEqual(true);
});

test('requires every party in a combined ballot primary', () => {
  expect(
    hasValidRegisteredVoterCountParties(electionCombinedPrimary, {
      'precinct-c1-w1-1': { total: 30, byParty: { 0: 10, 1: 20 } },
    })
  ).toEqual(false);
  expect(
    hasValidRegisteredVoterCountParties(electionCombinedPrimary, {
      'precinct-c1-w1-1': {
        total: 30,
        byParty: { 0: 10, 1: 20, [partyWithoutBallotStyle.id]: 0 },
      },
    })
  ).toEqual(true);
});

test('accepts any breakdown where no ballot style has a party', () => {
  expect(
    hasValidRegisteredVoterCountParties(electionGeneral, {
      [generalPrecinctId]: { total: 10, byParty: { 0: 10 } },
    })
  ).toEqual(true);
  expect(
    hasValidRegisteredVoterCountParties(electionGeneral, {
      [generalPrecinctId]: { total: 10, byParty: {}, nonpartisan: 10 },
    })
  ).toEqual(true);
});

test('validateRegisteredVoterCountBreakdowns accepts valid breakdowns', () => {
  expect(() =>
    validateRegisteredVoterCountBreakdowns(election, {
      'precinct-c1-w1-1': {
        total: 35,
        byParty: { 0: 10, 1: 20 },
        nonpartisan: 5,
      },
    })
  ).not.toThrow();
});

test('validateRegisteredVoterCountBreakdowns rejects a breakdown that does not sum to the total', () => {
  expect(() =>
    validateRegisteredVoterCountBreakdowns(election, {
      'precinct-c1-w1-1': { total: 100, byParty: { 0: 10, 1: 20 } },
    })
  ).toThrow(
    'Party and nonpartisan registered voter counts must sum to the total'
  );
});

test('validateRegisteredVoterCountBreakdowns rejects a breakdown missing a ballot-style party', () => {
  expect(() =>
    validateRegisteredVoterCountBreakdowns(election, {
      'precinct-c1-w1-1': { total: 10, byParty: { 0: 10 } },
    })
  ).toThrow(
    'Registered voter counts by party must include every party with a ballot style in the election, or every party in a combined ballot primary'
  );
});
