import { describe, expect, test, vi } from 'vitest';
import { electionTwoPartyPrimaryFixtures } from '@votingworks/fixtures';
import type { BallotStyle, Precinct } from '@votingworks/types';
import { getBallotPartyLabel } from '@votingworks/ui';
import {
  addBallotsPropsToPrintCountRow,
  findBallotStyleId,
  type FindBallotStyleArgs,
} from './ballot_styles.ts';

vi.mock(import('@votingworks/ui'), async (importActual) => ({
  ...(await importActual()),
  getBallotPartyLabel: vi.fn(),
}));

describe('findBallotStyleId()', () => {
  const precincts: readonly Precinct[] = [
    { districtIds: [], id: 'twoLang', name: 'Two Lang Precinct' },
    { districtIds: [], id: 'oneLang', name: 'One Lang Precinct' },
    { districtIds: [], id: 'partisanPrecinct', name: 'Partisan Precinct' },
    {
      id: 'splitPrecinct',
      name: 'Split Precinct',
      splits: [
        { districtIds: ['district1'], id: 'split4a', name: 'Split 4a' },
        { districtIds: ['district2'], id: 'split4b', name: 'Split 4b' },
      ],
    },
  ];

  const ballotStyles: readonly BallotStyle[] = [
    {
      districts: [],
      groupId: 'oneLang',
      id: 'oneLang_en',
      languages: ['en'],
      precincts: ['oneLang'],
    },
    {
      districts: [],
      groupId: 'twoLang',
      id: 'twoLang_bn',
      languages: ['bn', 'en'],
      precincts: ['twoLang'],
    },
    {
      districts: [],
      groupId: 'twoLang',
      id: 'twoLang_en',
      languages: ['en'],
      precincts: ['twoLang'],
    },
    {
      districts: [],
      groupId: 'party1',
      id: 'party1_bn',
      languages: ['bn', 'en'],
      partyId: 'party1',
      precincts: ['partisanPrecinct'],
    },
    {
      districts: [],
      groupId: 'party2',
      id: 'party2_bn',
      languages: ['bn', 'en'],
      partyId: 'party2',
      precincts: ['partisanPrecinct'],
    },
    {
      districts: ['district1'],
      groupId: 'split4a',
      id: 'split4a_en',
      languages: ['en'],
      precincts: ['splitPrecinct'],
    },
    {
      districts: ['district2'],
      groupId: 'split4b',
      id: 'split4b_en',
      languages: ['en'],
      precincts: ['splitPrecinct'],
    },
  ];

  function expectId(args: FindBallotStyleArgs, expected: string) {
    const actual = findBallotStyleId({ ballotStyles, precincts }, args);
    expect(actual).toEqual(expected);
  }

  test('with all args matched', () => {
    expectId({ languageCode: 'en', precinctId: 'oneLang' }, 'oneLang_en');
    expectId({ languageCode: 'en', precinctId: 'twoLang' }, 'twoLang_en');
    expectId({ languageCode: 'bn', precinctId: 'twoLang' }, 'twoLang_bn');

    expectId(
      { languageCode: 'bn', partyId: 'party1', precinctId: 'partisanPrecinct' },
      'party1_bn'
    );
    expectId(
      { languageCode: 'bn', partyId: 'party2', precinctId: 'partisanPrecinct' },
      'party2_bn'
    );

    expectId(
      { languageCode: 'en', precinctId: 'splitPrecinct', splitId: 'split4a' },
      'split4a_en'
    );
    expectId(
      { languageCode: 'en', precinctId: 'splitPrecinct', splitId: 'split4b' },
      'split4b_en'
    );
  });

  function expectToThrow(args: FindBallotStyleArgs, message: string | RegExp) {
    expect(() => findBallotStyleId({ ballotStyles, precincts }, args)).toThrow(
      message
    );
  }

  test('throws on missing split ID for a split precinct', () => {
    expectToThrow(
      { languageCode: 'en', precinctId: 'splitPrecinct' },
      /no precinct or split with id splitPrecinct found/i
    );
  });

  test('throws on unmatched split ID', () => {
    expectToThrow(
      { languageCode: 'en', precinctId: 'splitPrecinct', splitId: 'dud' },
      /no precinct or split with id dud found/i
    );
  });

  test('throws on empty party ID string', () => {
    expectToThrow(
      { languageCode: 'en', partyId: '', precinctId: 'twoLang' },
      /partyId must not be an empty string/
    );
  });

  test('throws on valid-but-mismatched precinct ID <> primary language', () => {
    expectToThrow(
      { languageCode: 'bn', precinctId: 'oneLang' },
      /no ballot style found/i
    );
  });

  test('throws on mismatched party ID', () => {
    expectToThrow(
      { languageCode: 'bn', precinctId: 'partisanPrecinct' },
      /no ballot style found/i
    );
    expectToThrow(
      { languageCode: 'bn', partyId: 'dud', precinctId: 'partisanPrecinct' },
      /no ballot style found/i
    );
  });
});

describe('addBallotsPropsToPrintCountRow()', () => {
  const election = electionTwoPartyPrimaryFixtures.readElection();
  const ballotStyle = election.ballotStyles[0]!;
  const printCountRow = {
    ballotStyleId: ballotStyle.id,
    precinctId: ballotStyle.precincts[0]!,
    absenteeCount: 1,
    precinctCount: 2,
    totalCount: 3,
  } as const;

  test('uses `getBallotPartyLabel()` result as the party name', () => {
    vi.mocked(getBallotPartyLabel).mockReturnValue('Mock Party Label');

    const result = addBallotsPropsToPrintCountRow(election, printCountRow);

    expect(result.partyName).toEqual('Mock Party Label');
    expect(result).toMatchObject(printCountRow);
    expect(getBallotPartyLabel).toHaveBeenCalledWith({ election, ballotStyle });
  });

  test('omits the party name when `getBallotPartyLabel()` returns `null`', () => {
    vi.mocked(getBallotPartyLabel).mockReturnValue(null);

    const result = addBallotsPropsToPrintCountRow(election, printCountRow);

    expect(result.partyName).toBeUndefined();
    expect(result).toMatchObject(printCountRow);
    expect(getBallotPartyLabel).toHaveBeenCalledWith({ election, ballotStyle });
  });
});
