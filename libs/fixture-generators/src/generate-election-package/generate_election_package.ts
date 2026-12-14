import * as tmp from 'tmp';
import {
  translateAllElectionPackageStrings,
  type ParsedElectionPackage,
} from '@votingworks/backend';
import {
  allBaseBallotProps,
  ballotTemplates,
  createPlaywrightRendererPool,
  hmpbStringsCatalog,
  layOutMinimalBallotsToCreateElectionDefinition,
} from '@votingworks/hmpb';
import {
  DEFAULT_SYSTEM_SETTINGS,
  type Election,
  ElectionPackageFileName,
  type ElectionPackageMetadata,
  getBallotLanguageConfigs,
  LanguageCode,
  LATEST_METADATA,
  LATEST_SOFTWARE_VERSION,
  mergeUiStrings,
} from '@votingworks/types';
import { createHash } from 'node:crypto';
import JsZip from 'jszip';
import { writeFile } from 'node:fs/promises';
import path from 'node:path';
import { GoogleCloudTranslatorWithElectionCache } from './translator_with_election_cache.ts';

// In order for the zip files generated to hash to the same value when the contents
// are the same we need to make sure the date on the files is always kept static.
const FIXTURES_FILE_DATE = new Date('2024-12-01T00:00:00Z');

tmp.setGracefulCleanup();

/**
 * Generates an election with mock content based on the given parameters.
 */
export async function generateElectionPackage(
  election: Election,
  assetDirectoryPath: string,
  isMultiLanguage: boolean,
  priorElectionPackage?: ParsedElectionPackage
): Promise<[string, string]> {
  const zip = new JsZip();

  const metadata: ElectionPackageMetadata = LATEST_METADATA;
  zip.file(
    ElectionPackageFileName.METADATA,
    JSON.stringify(metadata, null, 2),
    { date: FIXTURES_FILE_DATE }
  );

  const ballotLanguageConfigs = getBallotLanguageConfigs(
    isMultiLanguage ? Object.values(LanguageCode) : [LanguageCode.ENGLISH]
  );
  const translator = new GoogleCloudTranslatorWithElectionCache({
    priorElectionPackage,
  });

  const { appStrings, hmpbStrings, electionStrings } =
    await translateAllElectionPackageStrings(
      election,
      translator,
      hmpbStringsCatalog,
      ballotLanguageConfigs
    );

  zip.file(
    ElectionPackageFileName.APP_STRINGS,
    JSON.stringify(appStrings, null, 2),
    { date: FIXTURES_FILE_DATE }
  );

  const ballotStrings = mergeUiStrings(electionStrings, hmpbStrings);
  const electionWithBallotStrings: Election = {
    ...election,
    ballotStrings,
  };
  const rendererPool = await createPlaywrightRendererPool();
  const electionDefinition =
    await layOutMinimalBallotsToCreateElectionDefinition(
      rendererPool,
      ballotTemplates.VxDefaultBallot,
      allBaseBallotProps(electionWithBallotStrings),
      (bs) => bs.orderedCandidatesByContest,
      { format: 'vxf', version: LATEST_SOFTWARE_VERSION },
      DEFAULT_SYSTEM_SETTINGS,
      { path: tmp.dirSync({ unsafeCleanup: true }).name }
    );
  await rendererPool.close();

  zip.file(ElectionPackageFileName.ELECTION, electionDefinition.electionData, {
    date: FIXTURES_FILE_DATE,
  });

  zip.file(
    ElectionPackageFileName.SYSTEM_SETTINGS,
    JSON.stringify(DEFAULT_SYSTEM_SETTINGS, null, 2),
    { date: FIXTURES_FILE_DATE }
  );

  const zipContents = await zip.generateAsync({
    type: 'nodebuffer',
    streamFiles: true,
  });
  const fileName = `election-package-default-system-settings.zip`;
  const packageFilePath = path.join(assetDirectoryPath, fileName);
  const suffix = isMultiLanguage ? 'MultiLang' : 'EnglishOnly';
  const electionFilePath = path.join(
    assetDirectoryPath,
    `electionGeneratedWithGridLayouts${suffix}.json`
  );
  const electionPackageHash = createHash('sha256')
    .update(zipContents)
    .digest('hex');

  await writeFile(packageFilePath, zipContents);
  await writeFile(electionFilePath, electionDefinition.electionData);
  return [electionDefinition.ballotHash, electionPackageHash];
}
