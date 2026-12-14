import { afterAll, beforeAll, describe, expect, test, vi } from 'vitest';
import {
  electionFamousNames2021Fixtures,
  electionPrimaryPrecinctSplitsFixtures,
  makeTemporaryDirectory,
} from '@votingworks/fixtures';
import {
  readElectionPackageFromBuffer,
  translateAllElectionPackageStrings,
} from '@votingworks/backend';
import { makeMockGoogleCloudTranslationClient } from '@votingworks/backend/test-utils';
import { assert } from '@votingworks/basics';
import {
  type Election,
  mergeUiStrings,
  getBallotLanguageConfigs,
  LanguageCode,
  LATEST_SOFTWARE_VERSION,
  DEFAULT_SYSTEM_SETTINGS,
} from '@votingworks/types';
import {
  type RendererPool,
  allBaseBallotProps,
  ballotTemplates,
  createPlaywrightRendererPool,
  hmpbStringsCatalog,
  layOutMinimalBallotsToCreateElectionDefinition,
} from '@votingworks/hmpb';
import { GoogleCloudTranslatorWithElectionCache } from './translator_with_election_cache.ts';

vi.setConfig({
  testTimeout: 120_000,
});

let rendererPool: RendererPool;
beforeAll(async () => {
  rendererPool = await createPlaywrightRendererPool();
});

afterAll(async () => {
  await rendererPool.close();
});

const testCases = [
  {
    testName: 'electionPrimaryPrecinctSplitsFixtures',
    fixture: electionPrimaryPrecinctSplitsFixtures,
    isMultiLanguage: true,
  },
  {
    testName: 'electionFamousNames2021',
    fixture: electionFamousNames2021Fixtures,
    isMultiLanguage: false,
  },
];

describe('fixtures are up to date - run `pnpm generate-election-packages` if this test fails', () => {
  for (const { testName, fixture, isMultiLanguage } of testCases) {
    test(`Fixture for ${testName} is up to date`, async () => {
      const mockTranslationClient = makeMockGoogleCloudTranslationClient({
        fn: vi.fn,
      });

      const baseElection = fixture.baseElection_DEPRECATED.readElection();
      const { electionPackage } = (
        await readElectionPackageFromBuffer(fixture.electionPackage.asBuffer())
      ).unsafeUnwrap();

      const translator = new GoogleCloudTranslatorWithElectionCache({
        translationClient: mockTranslationClient,
        priorElectionPackage: electionPackage,
      });

      const {
        appStrings: newAppStrings,
        hmpbStrings: newHmpbStrings,
        electionStrings: newElectionStrings,
      } = await translateAllElectionPackageStrings(
        baseElection,
        translator,
        hmpbStringsCatalog,
        getBallotLanguageConfigs(
          isMultiLanguage ? Object.values(LanguageCode) : [LanguageCode.ENGLISH]
        )
      );
      const newCombinedStrings = mergeUiStrings(
        newAppStrings,
        newHmpbStrings,
        newElectionStrings
      );

      // Check that the strings have not changed.
      assert(electionPackage.uiStrings);
      expect(newCombinedStrings).toMatchObject(electionPackage.uiStrings);

      const ballotStrings = mergeUiStrings(newElectionStrings, newHmpbStrings);
      const electionWithBallotStrings: Election = {
        ...baseElection,
        ballotStrings,
      };

      // Check that the generated election's ballot hash has not changed.
      const electionDefinition =
        await layOutMinimalBallotsToCreateElectionDefinition(
          rendererPool,
          ballotTemplates.VxDefaultBallot,
          allBaseBallotProps(electionWithBallotStrings),
          (bs) => bs.orderedCandidatesByContest,
          { format: 'vxf', version: LATEST_SOFTWARE_VERSION },
          DEFAULT_SYSTEM_SETTINGS,
          { path: makeTemporaryDirectory() }
        );
      expect(electionDefinition.ballotHash).toEqual(
        electionPackage.electionDefinition.ballotHash
      );
    });
  }
});
