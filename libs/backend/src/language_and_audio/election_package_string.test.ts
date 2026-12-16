import fs from 'node:fs';
import path from 'node:path';

import { describe, expect, test, vi } from 'vitest';
import { electionPrimaryPrecinctSplitsFixtures } from '@votingworks/fixtures';
import { LanguageCode, type BallotLanguageConfigs } from '@votingworks/types';
import { assert } from '@votingworks/basics';
import { translateAllElectionPackageStrings } from './election_package_strings.ts';
import { GoogleCloudTranslator } from './translator.ts';
import { makeMockGoogleCloudTranslationClient } from './test_utils.ts';
import { mockHmpbStringsCatalog } from '../../test/fixtures/hmpb_strings_catalog.ts';

const allBallotLanguages: BallotLanguageConfigs = [
  {
    languages: [
      LanguageCode.ENGLISH,
      LanguageCode.CHINESE_SIMPLIFIED,
      LanguageCode.CHINESE_TRADITIONAL,
      LanguageCode.SPANISH,
    ],
  },
];

const appStringsCatalog = JSON.parse(
  fs.readFileSync(
    path.join(
      import.meta.dirname,
      `../../../ui/src/ui_strings/app_strings_catalog/latest.json`
    ),
    'utf-8'
  )
);

const appStringCount = Object.keys(appStringsCatalog).length;

describe('translateAllElectionPackageStrings', () => {
  test('should extract and translate election strings correctly for english only', async () => {
    const translationClient = makeMockGoogleCloudTranslationClient({
      fn: vi.fn,
    });
    const mockTranslator = new GoogleCloudTranslator({ translationClient });
    const election = electionPrimaryPrecinctSplitsFixtures.readElection();
    const { appStrings, hmpbStrings, electionStrings } =
      await translateAllElectionPackageStrings(
        election,
        mockTranslator,
        mockHmpbStringsCatalog,
        allBallotLanguages
      );

    expect(appStrings).toBeDefined();
    expect(Object.keys(appStrings)).toEqual([
      LanguageCode.ENGLISH,
      LanguageCode.CHINESE_SIMPLIFIED,
      LanguageCode.CHINESE_TRADITIONAL,
      LanguageCode.SPANISH,
    ]);
    assert(appStrings[LanguageCode.ENGLISH]);
    expect(Object.keys(appStrings[LanguageCode.ENGLISH]!)).toHaveLength(
      appStringCount
    );

    expect(hmpbStrings).toBeDefined();
    expect(Object.keys(hmpbStrings)).toEqual([
      LanguageCode.ENGLISH,
      LanguageCode.CHINESE_SIMPLIFIED,
      LanguageCode.CHINESE_TRADITIONAL,
      LanguageCode.SPANISH,
    ]);
    assert(hmpbStrings[LanguageCode.ENGLISH]);
    expect(Object.keys(hmpbStrings[LanguageCode.ENGLISH]!)).toHaveLength(2);

    expect(electionStrings).toBeDefined();
    expect(Object.keys(electionStrings)).toEqual([
      LanguageCode.ENGLISH,
      LanguageCode.CHINESE_SIMPLIFIED,
      LanguageCode.CHINESE_TRADITIONAL,
      LanguageCode.SPANISH,
    ]);
    assert(electionStrings[LanguageCode.ENGLISH]);
    expect(Object.keys(electionStrings[LanguageCode.ENGLISH]!)).toHaveLength(
      15
    );
  });
});
