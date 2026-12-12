import { expect, test } from 'vitest';
import { iter } from '@votingworks/basics';
import {
  readElectionGeneral,
  readElectionTwoPartyPrimary,
} from '@votingworks/fixtures';
import type { Contest, PollingPlace } from '@votingworks/types';
import { getFinalizeBlocker } from './finalize_blocker.ts';

const election = readElectionGeneral();

const absenteePollingPlace: PollingPlace = {
  id: 'absentee',
  name: 'Absentee',
  type: 'absentee',
  precincts: Object.fromEntries(
    election.precincts.map((precinct) => [precinct.id, { type: 'whole' }])
  ),
};

const straightPartyContest = {
  id: 'straight-party',
  type: 'straight-party',
} as unknown as Contest;

type FinalizeBlockerInput = Parameters<typeof getFinalizeBlocker>[0];

const finalizableInput: FinalizeBlockerInput = {
  appName: 'VxTest',
  features: {},
  electionType: 'general',
  parties: election.parties,
  ballotStyles: election.ballotStyles,
  contests: election.contests,
  precincts: election.precincts,
  registeredVoterCounts: {},
  pollingPlaces: [],
};

test('no blocker for a finalizable election', () => {
  expect(getFinalizeBlocker(finalizableInput)).toEqual(undefined);
});

test('blocks an election without ballot styles', () => {
  expect(getFinalizeBlocker({ ...finalizableInput, ballotStyles: [] })).toEqual(
    {
      title: 'Ballots Incomplete',
      message:
        'VxTest will create ballot styles for your election once you have created districts, precincts, and contests.',
    }
  );
});

test('blocks a general election that needs a straight party contest without one', () => {
  const input: FinalizeBlockerInput = {
    ...finalizableInput,
    features: { STRAIGHT_PARTY_VOTING: true },
  };
  expect(getFinalizeBlocker(input)?.title).toEqual(
    'Cannot generate straight party contest'
  );
  expect(
    getFinalizeBlocker({
      ...input,
      contests: [...election.contests, straightPartyContest],
    })
  ).toEqual(undefined);
  expect(getFinalizeBlocker({ ...input, electionType: 'primary' })).toEqual(
    undefined
  );
});

test('blocks partial registered voter counts', () => {
  const [precinct] = election.precincts;
  expect(
    getFinalizeBlocker({
      ...finalizableInput,
      registeredVoterCounts: { [precinct!.id]: { total: 100 } },
    })?.title
  ).toEqual(
    'Registered voter counts must be provided for all precincts and splits, or none.'
  );
});

test('blocks party breakdowns missing a party with a ballot style', () => {
  const primaryElection = readElectionTwoPartyPrimary();
  const [mammal, fish] = primaryElection.parties;
  const input: FinalizeBlockerInput = {
    ...finalizableInput,
    electionType: 'primary',
    primaryType: 'closed',
    parties: primaryElection.parties,
    ballotStyles: primaryElection.ballotStyles,
    contests: primaryElection.contests,
    precincts: primaryElection.precincts,
  };
  function countsFor(byParty: Record<string, number>) {
    return Object.fromEntries(
      primaryElection.precincts.map((precinct) => [
        precinct.id,
        {
          total: iter(Object.values(byParty)).sum(),
          byParty,
        },
      ])
    );
  }

  expect(
    getFinalizeBlocker({
      ...input,
      registeredVoterCounts: countsFor({ [mammal!.id]: 10, [fish!.id]: 20 }),
    })
  ).toEqual(undefined);
  expect(
    getFinalizeBlocker({
      ...input,
      registeredVoterCounts: countsFor({ [mammal!.id]: 10 }),
    })
  ).toEqual({
    title: 'Registered voter counts must include every party.',
    message:
      'Some precincts or splits are missing a registered voter count for a party. Enter counts for every party on the Registered Voters tab before finalizing.',
  });
});

test('blocks precincts without an absentee polling place when polling places are edited', () => {
  const input: FinalizeBlockerInput = {
    ...finalizableInput,
    features: { EDIT_POLLING_PLACES: true },
  };
  expect(getFinalizeBlocker(input)?.title).toEqual(
    'Absentee polling places must cover every precinct.'
  );
  expect(
    getFinalizeBlocker({ ...input, pollingPlaces: [absenteePollingPlace] })
  ).toEqual(undefined);
  expect(
    getFinalizeBlocker({
      ...input,
      features: { ...input.features, OMIT_ABSENTEE_POLLING_PLACES: true },
    })
  ).toEqual(undefined);
});

test('blocks an election that exceeds system limits', () => {
  expect(
    getFinalizeBlocker({
      ...finalizableInput,
      systemLimitViolation: {
        limitScope: 'contest',
        limitType: 'candidates',
        valueExceedingLimit: 101,
        contestId: 'mayor',
      },
    })
  ).toEqual({
    title: 'Election Exceeds System Limits',
    message:
      'Number of candidates in contest mayor (101) exceeds system limit of 100. Edit the election to stay within system limits before finalizing.',
    severity: 'warning',
  });
});
