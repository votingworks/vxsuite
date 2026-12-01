import { expect, test } from 'vitest';
import { DateWithoutTime } from '@votingworks/basics';
import { constructElectionKey } from './auth.ts';
import { election } from '../../test/election.ts';

test('constructElectionKey', () => {
  expect(constructElectionKey(election)).toEqual({
    id: 'election-1',
    date: new DateWithoutTime('2020-11-03'),
  });
});
