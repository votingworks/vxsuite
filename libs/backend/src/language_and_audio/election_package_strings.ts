import type {
  BallotLanguageConfigs,
  Election,
  UiStringsPackage,
} from '@votingworks/types';
import type { Translator } from './translator.ts';
import { translateAppStrings } from './app_strings.ts';
import { translateElectionAndHmpbStrings } from './ballot_strings.ts';
import type { ElectionStringTranslationOptions } from './election_strings.ts';

/**
 * Bundle of the three translated string packages included in the election package.
 */
export interface ElectionPackageStrings {
  appStrings: UiStringsPackage;
  hmpbStrings: UiStringsPackage;
  electionStrings: UiStringsPackage;
}

/**
 * Helper function to generate all necessary strings used in an election package.
 * Returns three packages of strings: app strings, HMPB strings, and election strings.
 */
export async function translateAllElectionPackageStrings(
  election: Election,
  translator: Translator,
  hmpbStringsCatalog: Record<string, string>,
  ballotLanguageConfigs: BallotLanguageConfigs,
  options: ElectionStringTranslationOptions = {}
): Promise<ElectionPackageStrings> {
  const { hmpbStrings, electionStrings } =
    await translateElectionAndHmpbStrings(
      translator,
      election,
      hmpbStringsCatalog,
      ballotLanguageConfigs,
      options
    );

  const appStrings = await translateAppStrings(
    translator,
    'latest',
    ballotLanguageConfigs
  );

  return { appStrings, hmpbStrings, electionStrings };
}
