import React, { useState } from 'react';
import { assertDefined } from '@votingworks/basics';
import { Link, Redirect, Route, Switch, useParams } from 'react-router-dom';
import type { ElectionInfo } from '@votingworks/election-definition-backend';
import {
  type ElectionId,
  LanguageCode,
  type NonEnglishLanguageCode,
} from '@votingworks/types';
import { Button, Callout, SearchSelect, styled } from '@votingworks/ui';
import {
  format,
  generateFileTimeSuffix,
  SECTION_SEPARATOR,
} from '@votingworks/utils';
import {
  getCurrentInProgressElection,
  getElectionPackageRenderingStatus,
  saveTranslationsFile,
} from '../api.ts';
import { SaveBackendFileModal } from '../components/save_backend_file_modal.tsx';
import { routerPaths } from '../router_paths.ts';
import { ElectionDefinitionNavigationScreen } from './election_definition_navigation_screen.tsx';

const Row = styled.div`
  align-items: center;
  display: flex;
  gap: 1rem;
`;

function SaveTranslationsButton({
  electionId,
  languageCode,
}: {
  electionId: ElectionId;
  languageCode: NonEnglishLanguageCode;
}): JSX.Element {
  const saveTranslationsFileMutation = saveTranslationsFile.useMutation();
  const [filename, setFilename] = useState<string>();

  return (
    <React.Fragment>
      <Button
        icon="Export"
        onPress={() =>
          setFilename(
            `translations-${languageCode}${SECTION_SEPARATOR}${generateFileTimeSuffix()}.csv`
          )
        }
      >
        Save Translations
      </Button>
      {filename && (
        <SaveBackendFileModal
          saveFileStatus={saveTranslationsFileMutation.status}
          saveFile={({ filename: saveFilename }) =>
            saveTranslationsFileMutation.mutate({
              electionId,
              languageCode,
              filename: saveFilename,
            })
          }
          saveFileResult={saveTranslationsFileMutation.data}
          resetSaveFileResult={saveTranslationsFileMutation.reset}
          onClose={() => setFilename(undefined)}
          fileType="translations file"
          fileTypeTitle="Translations"
          filename={filename}
        />
      )}
    </React.Fragment>
  );
}

function LanguageTranslations({
  electionId,
  languageCodes,
  defaultLanguageCode,
}: {
  electionId: ElectionId;
  languageCodes: NonEnglishLanguageCode[];
  defaultLanguageCode: NonEnglishLanguageCode;
}): JSX.Element {
  const [selectedLanguageCode, setSelectedLanguageCode] =
    useState(defaultLanguageCode);
  return (
    <Row>
      <SearchSelect
        aria-label="Language"
        isSearchable={false}
        options={languageCodes.map((code) => ({
          value: code,
          label: format.languageDisplayName({
            languageCode: code,
            displayLanguageCode: LanguageCode.ENGLISH,
          }),
        }))}
        value={selectedLanguageCode}
        onChange={(code) => setSelectedLanguageCode(assertDefined(code))}
      />
      <SaveTranslationsButton
        electionId={electionId}
        languageCode={selectedLanguageCode}
      />
    </Row>
  );
}

function TranslationsContent({
  electionInfo,
}: {
  electionInfo: ElectionInfo;
}): JSX.Element | null {
  const { electionId } = electionInfo;
  const getElectionPackageQuery =
    getElectionPackageRenderingStatus.usePollingQuery(electionId);
  const languageCodes = Object.values(LanguageCode).filter(
    (code): code is NonEnglishLanguageCode =>
      code !== LanguageCode.ENGLISH && electionInfo.languageCodes.includes(code)
  );
  const [defaultLanguageCode] = languageCodes;

  if (!getElectionPackageQuery.isSuccess) {
    return null;
  }
  if (getElectionPackageQuery.data?.status === 'loaded') {
    return <Redirect to={routerPaths.electionDefinitionInfo(electionId)} />;
  }

  return (
    <ElectionDefinitionNavigationScreen
      electionId={electionId}
      title="Translations"
    >
      {defaultLanguageCode ? (
        <LanguageTranslations
          electionId={electionId}
          languageCodes={languageCodes}
          defaultLanguageCode={defaultLanguageCode}
        />
      ) : (
        <Callout icon="Info" color="neutral">
          <div>
            English is the only ballot language enabled. To enable other
            languages, go to{' '}
            <Link to={routerPaths.electionDefinitionInfo(electionId)}>
              Election Info
            </Link>
            .
          </div>
        </Callout>
      )}
    </ElectionDefinitionNavigationScreen>
  );
}

function TranslationsElectionScreen(): JSX.Element | null {
  const { electionId } = useParams<{ electionId: ElectionId }>();
  const getCurrentInProgressElectionQuery =
    getCurrentInProgressElection.useQuery();

  if (!getCurrentInProgressElectionQuery.isSuccess) {
    return null;
  }
  const electionInfo = getCurrentInProgressElectionQuery.data;
  if (electionInfo?.electionId !== electionId) {
    return <Redirect to={routerPaths.election} />;
  }

  return <TranslationsContent electionInfo={electionInfo} />;
}

export function TranslationsScreen(): JSX.Element {
  return (
    <Switch>
      <Route path={`${routerPaths.translations}/:electionId`}>
        <TranslationsElectionScreen />
      </Route>
      <Redirect to={routerPaths.election} />
    </Switch>
  );
}
