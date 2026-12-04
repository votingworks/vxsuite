import { expect, test } from 'vitest';
import { readElectionGeneral } from '@votingworks/fixtures';
import {
  type Admin,
  type BallotStyleGroupId,
  Tabulation,
} from '@votingworks/types';
import {
  assertIsBackendFilter,
  convertFrontendFilter,
  getFilterPrecinctIds,
} from './filters.ts';

const electionGeneral = readElectionGeneral();

test('convertFrontendFilter', () => {
  expect(
    convertFrontendFilter(
      {
        districtIds: ['district-1'],
      },
      electionGeneral
    )
  ).toEqual({
    ballotStyleGroupIds: ['12', '5'] as BallotStyleGroupId[],
  });

  expect(
    convertFrontendFilter(
      {
        districtIds: ['district-2'],
      },
      electionGeneral
    )
  ).toEqual({
    ballotStyleGroupIds: ['12'],
  });

  expect(
    convertFrontendFilter(
      {
        districtIds: ['district-1', 'district-2'],
      },
      electionGeneral
    )
  ).toEqual({
    ballotStyleGroupIds: ['12', '5'] as BallotStyleGroupId[],
  });

  expect(
    convertFrontendFilter(
      {
        votingMethods: ['absentee'],
        ballotStyleGroupIds: ['12'] as BallotStyleGroupId[],
      },
      electionGeneral
    )
  ).toEqual({
    votingMethods: ['absentee'],
    ballotStyleGroupIds: ['12'],
  });

  expect(
    convertFrontendFilter(
      {
        districtIds: ['district-2'],
        ballotStyleGroupIds: ['12'] as BallotStyleGroupId[],
      },
      electionGeneral
    )
  ).toEqual({
    ballotStyleGroupIds: ['12'],
  });

  // should exclude all ballots, because there is no intersection between district and ballot styles
  expect(
    convertFrontendFilter(
      {
        districtIds: ['district-2'],
        ballotStyleGroupIds: ['5'] as BallotStyleGroupId[],
      },
      electionGeneral
    )
  ).toEqual({
    ballotStyleGroupIds: [],
  });

  expect(
    convertFrontendFilter(
      {
        districtIds: ['district-2'],
        pollingPlaceIds: ['23-polling-place'],
      },
      electionGeneral
    )
  ).toEqual({
    ballotStyleGroupIds: ['12'],
    pollingPlaceIds: ['23-polling-place'],
  });
});

// Center Springfield covers precinct 23, North Springfield covers precinct 21.
test('getFilterPrecinctIds', () => {
  expect(getFilterPrecinctIds(electionGeneral, {})).toBeUndefined();
  expect(
    getFilterPrecinctIds(electionGeneral, { precinctIds: ['21', '23'] })
  ).toEqual(['21', '23']);

  expect(
    getFilterPrecinctIds(electionGeneral, {
      pollingPlaceIds: ['23-polling-place'],
    })
  ).toEqual(['23']);

  // multiple polling places union their precincts
  expect(
    getFilterPrecinctIds(electionGeneral, {
      pollingPlaceIds: ['23-polling-place', '21-polling-place'],
    })
  ).toEqual(['23', '21']);

  // ...intersected with any precincts already selected
  expect(
    getFilterPrecinctIds(electionGeneral, {
      pollingPlaceIds: ['23-polling-place'],
      precinctIds: ['21', '23'],
    })
  ).toEqual(['23']);
  expect(
    getFilterPrecinctIds(electionGeneral, {
      pollingPlaceIds: ['23-polling-place'],
      precinctIds: ['21'],
    })
  ).toEqual([]);

  // manual tallies have no polling place to take precincts from
  expect(
    getFilterPrecinctIds(electionGeneral, {
      pollingPlaceIds: [Tabulation.MANUAL_POLLING_PLACE_ID],
      precinctIds: ['21', '23'],
    })
  ).toEqual(['21', '23']);
});

test('assertIsBackendFilter', () => {
  const filter: Admin.FrontendReportingFilter = {
    districtIds: ['12'],
  };
  expect(() => {
    assertIsBackendFilter(filter);
  }).toThrowError();

  expect(() => {
    assertIsBackendFilter({ precinctIds: ['precinct-1'] });
  }).not.toThrowError();
});
