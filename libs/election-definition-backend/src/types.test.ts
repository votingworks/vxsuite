import { expect, test } from 'vitest';
import { DateWithoutTime } from '@votingworks/basics';
import { LanguageCode, safeParse, unsafeParse } from '@votingworks/types';
import { type ElectionInfoUpdate, ElectionInfoUpdateSchema } from './types.ts';

const electionInfoUpdate: ElectionInfoUpdate = {
  electionId: 'election-1',
  type: 'general',
  primaryType: null,
  date: new DateWithoutTime('2026-11-03'),
  title: 'General Election',
  state: 'Demo State',
  jurisdictionName: 'Demo County',
  seal: '',
  languageCodes: [LanguageCode.ENGLISH],
};

test('ElectionInfoUpdateSchema trims text fields', () => {
  expect(
    unsafeParse(ElectionInfoUpdateSchema, {
      ...electionInfoUpdate,
      title: '  General Election ',
      state: ' Demo State',
      jurisdictionName: 'Demo County  ',
    })
  ).toEqual(electionInfoUpdate);
});

test.each(['title', 'state', 'jurisdictionName'] as const)(
  'ElectionInfoUpdateSchema rejects a blank %s',
  (field) => {
    expect(() =>
      unsafeParse(ElectionInfoUpdateSchema, {
        ...electionInfoUpdate,
        [field]: '   ',
      })
    ).toThrow();
  }
);

test('ElectionInfoUpdateSchema rejects primary elections with no `primaryType`', () => {
  const res = safeParse(ElectionInfoUpdateSchema, {
    ...electionInfoUpdate,
    type: 'primary',
    primaryType: null,
  });
  expect(res.err()?.message).toContain('primary type is required');
});

test('ElectionInfoUpdateSchema rejects general elections with `primaryType` set', () => {
  const res = safeParse(ElectionInfoUpdateSchema, {
    ...electionInfoUpdate,
    type: 'general',
    primaryType: 'closed',
  });
  expect(res.err()?.message).toContain('primary type must not be set');
});
