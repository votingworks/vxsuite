import { describe, expect, test, vi } from 'vitest';
import {
  electionPrimaryPrecinctSplitsFixtures,
  electionTwoPartyPrimaryFixtures,
} from '@votingworks/fixtures';
import {
  LanguageCode,
  type BallotLanguageConfigs,
  type CandidateContest,
  type Election,
  ElectionStringKey,
} from '@votingworks/types';
import { assert, find } from '@votingworks/basics';
import {
  type ElectionString,
  type ElectionStringTranslationOptions,
  extractAndTranslateElectionStrings,
  shouldTranslateElectionString,
} from './election_strings.ts';
import { GoogleCloudTranslator } from './translator.ts';
import {
  makeMockGoogleCloudTranslationClient,
  mockCloudTranslatedText,
} from './test_utils.ts';

const englishOnlyConfig: BallotLanguageConfigs = [
  { languages: [LanguageCode.ENGLISH] },
];
const englishSpanishLanguageConfig: BallotLanguageConfigs = [
  { languages: [LanguageCode.ENGLISH, LanguageCode.SPANISH] },
];
const englishChineseSpanishLanguageConfig: BallotLanguageConfigs = [
  {
    languages: [
      LanguageCode.ENGLISH,
      LanguageCode.CHINESE_SIMPLIFIED,
      LanguageCode.SPANISH,
    ],
  },
];

describe('extractAndTranslateElectionStrings', () => {
  test('should extract and translate election strings correctly for english only', async () => {
    const translationClient = makeMockGoogleCloudTranslationClient({
      fn: vi.fn,
    });
    const mockTranslator = new GoogleCloudTranslator({ translationClient });
    const result = await extractAndTranslateElectionStrings(
      mockTranslator,
      electionPrimaryPrecinctSplitsFixtures.readElection(),
      englishOnlyConfig
    );

    expect(result).toBeDefined();
    expect(Object.keys(result)).toEqual([LanguageCode.ENGLISH]);
    const englishResults = result[LanguageCode.ENGLISH];
    assert(englishResults);
    expect(englishResults).toMatchSnapshot();
  });

  test('should extract and translate election strings correctly for english only with election with contest term', async () => {
    const translationClient = makeMockGoogleCloudTranslationClient({
      fn: vi.fn,
    });
    const mockTranslator = new GoogleCloudTranslator({ translationClient });
    const result = await extractAndTranslateElectionStrings(
      mockTranslator,
      electionTwoPartyPrimaryFixtures.readElection(),
      englishOnlyConfig
    );

    expect(result).toBeDefined();
    expect(Object.keys(result)).toEqual([LanguageCode.ENGLISH]);
    const englishResults = result[LanguageCode.ENGLISH];
    assert(englishResults);
    expect(englishResults).toMatchSnapshot();
  });

  test('should extract and translate candidate designations', async () => {
    const baseElection = electionTwoPartyPrimaryFixtures.readElection();
    const contest = find(
      baseElection.contests,
      (c): c is CandidateContest => c.type === 'candidate'
    );
    const [candidateWithDesignation, ...otherCandidates] = contest.candidates;
    assert(candidateWithDesignation);
    assert(otherCandidates.length > 0);

    const election: Election = {
      ...baseElection,
      contests: baseElection.contests.map((c) =>
        c.id === contest.id
          ? {
              ...contest,
              candidates: [
                { ...candidateWithDesignation, designation: 'Incumbent' },
                ...otherCandidates,
              ],
            }
          : c
      ),
    };

    const translationClient = makeMockGoogleCloudTranslationClient({
      fn: vi.fn,
    });
    const mockTranslator = new GoogleCloudTranslator({ translationClient });
    const result = await extractAndTranslateElectionStrings(
      mockTranslator,
      election,
      englishSpanishLanguageConfig
    );

    // Only candidates with a designation are extracted.
    expect(
      result[LanguageCode.ENGLISH]?.[ElectionStringKey.CANDIDATE_DESIGNATION]
    ).toEqual({ [candidateWithDesignation.id]: 'Incumbent' });

    // Unlike candidate names, designations are translated.
    expect(
      result[LanguageCode.SPANISH]?.[ElectionStringKey.CANDIDATE_DESIGNATION]
    ).toEqual({
      [candidateWithDesignation.id]: mockCloudTranslatedText(
        'Incumbent',
        LanguageCode.SPANISH
      ),
    });
  });

  test('should extract and translate election strings correctly for multiple languages', async () => {
    const translationClient = makeMockGoogleCloudTranslationClient({
      fn: vi.fn,
    });
    const mockTranslator = new GoogleCloudTranslator({ translationClient });
    const result = await extractAndTranslateElectionStrings(
      mockTranslator,
      electionPrimaryPrecinctSplitsFixtures.readElection(),
      englishSpanishLanguageConfig
    );

    expect(result).toBeDefined();
    expect(Object.keys(result)).toEqual([
      LanguageCode.ENGLISH,
      LanguageCode.SPANISH,
    ]);
    const englishResults = result[LanguageCode.ENGLISH];
    const spanishResults = result[LanguageCode.SPANISH];
    assert(englishResults);
    assert(spanishResults);
    // Should translate all the same fields
    expect(spanishResults).toMatchSnapshot();
  });

  test('should keep candidate names in English by default', async () => {
    const translationClient = makeMockGoogleCloudTranslationClient({
      fn: vi.fn,
    });
    const mockTranslator = new GoogleCloudTranslator({ translationClient });
    const result = await extractAndTranslateElectionStrings(
      mockTranslator,
      electionPrimaryPrecinctSplitsFixtures.readElection(),
      englishChineseSpanishLanguageConfig
    );

    expect(
      result[LanguageCode.ENGLISH]?.[ElectionStringKey.CANDIDATE_NAME]
    ).toBeDefined();
    expect(
      result[LanguageCode.CHINESE_SIMPLIFIED]?.[
        ElectionStringKey.CANDIDATE_NAME
      ]
    ).toBeUndefined();
    expect(
      result[LanguageCode.SPANISH]?.[ElectionStringKey.CANDIDATE_NAME]
    ).toBeUndefined();
  });

  test('should transliterate candidate names for non-Latin-script languages when enabled', async () => {
    const translationClient = makeMockGoogleCloudTranslationClient({
      fn: vi.fn,
    });
    const mockTranslator = new GoogleCloudTranslator({ translationClient });
    const result = await extractAndTranslateElectionStrings(
      mockTranslator,
      electionPrimaryPrecinctSplitsFixtures.readElection(),
      englishChineseSpanishLanguageConfig,
      { shouldTransliterateCandidateNames: true }
    );

    const englishNames =
      result[LanguageCode.ENGLISH]?.[ElectionStringKey.CANDIDATE_NAME];
    const chineseNames =
      result[LanguageCode.CHINESE_SIMPLIFIED]?.[
        ElectionStringKey.CANDIDATE_NAME
      ];
    assert(typeof englishNames === 'object');
    assert(typeof chineseNames === 'object');

    expect(englishNames['horse']).toEqual('Horse');
    expect(chineseNames['horse']).toEqual(
      mockCloudTranslatedText('Horse', LanguageCode.CHINESE_SIMPLIFIED)
    );
    expect(Object.keys(chineseNames)).toEqual(Object.keys(englishNames));

    // Latin-script languages keep the English name.
    expect(
      result[LanguageCode.SPANISH]?.[ElectionStringKey.CANDIDATE_NAME]
    ).toBeUndefined();
  });
});

test('shouldTranslateElectionString', () => {
  const contestTitle: ElectionString = {
    stringKey: [ElectionStringKey.CONTEST_TITLE, 'best-animal'],
    stringInEnglish: 'Best Animal',
  };
  const candidateName: ElectionString = {
    stringKey: [ElectionStringKey.CANDIDATE_NAME, 'horse'],
    stringInEnglish: 'Horse',
  };
  const ballotStyleId: ElectionString = {
    stringKey: [ElectionStringKey.BALLOT_STYLE_ID, '1-Ma_en'],
    stringInEnglish: '1-Ma',
  };
  const electionDate: ElectionString = {
    stringKey: ElectionStringKey.ELECTION_DATE,
    stringInEnglish: 'September 8, 2021',
  };
  const transliterate: ElectionStringTranslationOptions = {
    shouldTransliterateCandidateNames: true,
  };
  const { ENGLISH, SPANISH, CHINESE_SIMPLIFIED } = LanguageCode;

  expect(shouldTranslateElectionString(contestTitle, SPANISH)).toEqual(true);
  expect(shouldTranslateElectionString(contestTitle, ENGLISH)).toEqual(true);

  expect(shouldTranslateElectionString(ballotStyleId, SPANISH)).toEqual(false);
  expect(shouldTranslateElectionString(ballotStyleId, ENGLISH)).toEqual(false);

  expect(shouldTranslateElectionString(electionDate, SPANISH)).toEqual(false);
  expect(shouldTranslateElectionString(electionDate, ENGLISH)).toEqual(false);

  expect(shouldTranslateElectionString(candidateName, ENGLISH)).toEqual(true);
  expect(shouldTranslateElectionString(candidateName, SPANISH)).toEqual(false);
  expect(
    shouldTranslateElectionString(candidateName, SPANISH, transliterate)
  ).toEqual(false);
  expect(
    shouldTranslateElectionString(candidateName, CHINESE_SIMPLIFIED)
  ).toEqual(false);
  expect(
    shouldTranslateElectionString(
      candidateName,
      CHINESE_SIMPLIFIED,
      transliterate
    )
  ).toEqual(true);
});
