import React, { useState } from 'react';
import { assertDefined } from '@votingworks/basics';
import { Redirect, Route, Switch, useParams } from 'react-router-dom';
import type { ElectionInfo } from '@votingworks/election-definition-backend';
import { FixedViewport } from '@votingworks/election-definition-ui';
import { type ElectionId, LanguageCode } from '@votingworks/types';
import { Button, SearchSelect, styled } from '@votingworks/ui';
import {
  format,
  generateFileTimeSuffix,
  languageSort,
  SECTION_SEPARATOR,
} from '@votingworks/utils';
import {
  getCurrentInProgressElection,
  getElectionPackageRenderingStatus,
  saveAudioFiles,
} from '../api.ts';
import { SaveBackendFileModal } from '../components/save_backend_file_modal.tsx';
import { routerPaths } from '../router_paths.ts';
import { ElectionDefinitionNavigationScreen } from './election_definition_navigation_screen.tsx';

const TopRow = styled.div`
  align-items: center;
  display: flex;
  gap: 1rem;
  justify-content: space-between;
  padding: 1rem;
`;

function SaveAudioFilesButton({
  electionId,
  languageCode,
}: {
  electionId: ElectionId;
  languageCode: LanguageCode;
}): JSX.Element {
  const saveAudioFilesMutation = saveAudioFiles.useMutation();
  const [filename, setFilename] = useState<string>();

  return (
    <React.Fragment>
      <Button
        icon="Export"
        onPress={() =>
          setFilename(
            `audio-${languageCode}${SECTION_SEPARATOR}${generateFileTimeSuffix()}.zip`
          )
        }
      >
        Save Audio Files
      </Button>
      {filename && (
        <SaveBackendFileModal
          saveFileStatus={saveAudioFilesMutation.status}
          saveFile={({ filename: saveFilename }) =>
            saveAudioFilesMutation.mutate({
              electionId,
              languageCode,
              filename: saveFilename,
            })
          }
          saveFileResult={saveAudioFilesMutation.data}
          resetSaveFileResult={saveAudioFilesMutation.reset}
          onClose={() => setFilename(undefined)}
          fileType="audio files"
          fileTypeTitle="Audio Files"
          filename={filename}
        />
      )}
    </React.Fragment>
  );
}

function LanguageAudio({
  electionId,
  languageCodes,
}: {
  electionId: ElectionId;
  languageCodes: LanguageCode[];
}): JSX.Element {
  const [selectedLanguageCode, setSelectedLanguageCode] = useState(
    assertDefined(languageCodes[0])
  );
  return (
    <FixedViewport>
      <TopRow>
        <SearchSelect
          aria-label="Language"
          style={{ width: '12rem', flexShrink: 0 }}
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
        <SaveAudioFilesButton
          electionId={electionId}
          languageCode={selectedLanguageCode}
        />
      </TopRow>
    </FixedViewport>
  );
}

function AudioContent({
  electionInfo,
}: {
  electionInfo: ElectionInfo;
}): JSX.Element | null {
  const { electionId } = electionInfo;
  const getElectionPackageQuery =
    getElectionPackageRenderingStatus.useQuery(electionId);

  if (!getElectionPackageQuery.isSuccess) {
    return null;
  }
  if (getElectionPackageQuery.data?.status === 'loaded') {
    return <Redirect to={routerPaths.electionDefinitionInfo(electionId)} />;
  }
  const languageCodes = electionInfo.languageCodes.toSorted(languageSort);

  return (
    <ElectionDefinitionNavigationScreen
      electionId={electionId}
      title="Audio"
      noPadding
    >
      <LanguageAudio electionId={electionId} languageCodes={languageCodes} />
    </ElectionDefinitionNavigationScreen>
  );
}

function AudioElectionScreen(): JSX.Element | null {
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

  return <AudioContent electionInfo={electionInfo} />;
}

export function AudioScreen(): JSX.Element {
  return (
    <Switch>
      <Route path={`${routerPaths.audio}/:electionId`}>
        <AudioElectionScreen />
      </Route>
      <Redirect to={routerPaths.election} />
    </Switch>
  );
}
