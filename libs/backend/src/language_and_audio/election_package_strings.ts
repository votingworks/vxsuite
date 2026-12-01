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
 * Helper function to generate all necessary strings used in an election package.
 * Returns three packages of strings: app strings, HMPB strings, and election strings.
 */
export async function getAllStringsForElectionPackage(
  election: Election,
  translator: Translator,
  hmpbStringsCatalog: Record<string, string>,
  ballotLanguageConfigs: BallotLanguageConfigs,
  options: ElectionStringTranslationOptions = {}
): Promise<[UiStringsPackage, UiStringsPackage, UiStringsPackage]> {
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

  return [appStrings, hmpbStrings, electionStrings];
}
