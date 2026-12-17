import React, { useMemo, useState } from 'react';
import type {
  AudioImportError,
  AudioString,
  InvalidAudioEntry,
} from '@votingworks/admin-backend';
import {
  assertDefined,
  groupBy,
  throwIllegalValue,
  unique,
} from '@votingworks/basics';
import { Redirect, Route, Switch, useParams } from 'react-router-dom';
import type { ElectionInfo } from '@votingworks/election-definition-backend';
import { EntityList, FixedViewport } from '@votingworks/election-definition-ui';
import { type ElectionId, LanguageCode } from '@votingworks/types';
import {
  Button,
  Callout,
  Card,
  cssThemedScrollbars,
  Icons,
  H1,
  LabelledText,
  Modal,
  P,
  SearchSelect,
  styled,
  useQueryChangeListener,
} from '@votingworks/ui';
import {
  FILE_NOT_ON_USB_DRIVE_MESSAGE,
  format,
  generateFileTimeSuffix,
  languageSort,
  SECTION_SEPARATOR,
} from '@votingworks/utils';
import pluralize from 'pluralize';
import {
  getAudioClip,
  getAudioStrings,
  getCurrentInProgressElection,
  getElectionPackageRenderingStatus,
  getUsbDriveStatus,
  loadAudioFiles,
  saveAudioFiles,
} from '../api.ts';
import { SaveBackendFileModal } from '../components/save_backend_file_modal.tsx';
import { routerPaths } from '../router_paths.ts';
import { AudioClipPlayer } from './audio_clip_player.tsx';
import { ElectionDefinitionNavigationScreen } from './election_definition_navigation_screen.tsx';
import {
  Container,
  DetailHeading,
  DetailPanel,
  ItemLabel,
  ItemText,
  ListBox,
  ListColumn,
  plainText,
  StatusLine,
  StringKey,
  StringSearch,
  StringText,
  TextCardLabel,
} from './string_viewer.tsx';

const TopRow = styled.div`
  align-items: center;
  display: flex;
  gap: 1rem;
  justify-content: space-between;
  padding: 1rem;
`;

const PickerRow = styled.div`
  align-items: center;
  display: flex;
  gap: 1rem;
  min-width: 0;
`;

const Actions = styled.div`
  display: flex;
  flex-shrink: 0;
  gap: 0.5rem;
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

const LoadingMessage = styled(H1)`
  margin: 0;
`;

const LoadedCount = styled.div`
  font-size: 1.8rem;
  font-weight: ${(p) => p.theme.sizes.fontWeight.semiBold};
  line-height: 1.2;
`;

const ScrollingModalContent = styled.div`
  min-height: 0;
  overflow-y: auto;

  ${cssThemedScrollbars}
`;

const Callouts = styled.div`
  display: flex;
  flex-direction: column;
  gap: 0.5rem;
`;

const IdList = styled(Card)`
  background: ${(p) => p.theme.colors.containerLow};
  margin-top: 0.5rem;
  max-height: 5rem;
  overflow-y: auto;
  overflow-wrap: anywhere;
  font-size: 0.8rem;

  > div {
    padding: 0.375rem 0.5rem;
  }

  ${cssThemedScrollbars}
`;

function invalidEntriesMessage(reason: InvalidAudioEntry['reason']): string {
  switch (reason) {
    case 'DuplicateKey':
      return 'The manifest has more than one row with the same IDs. Remove the duplicate rows.';
    case 'InvalidKey':
      return 'The following IDs in the manifest were not found in the election definition. They may have been removed. Save a new copy of the audio files to get the latest set of IDs.';
    case 'TextMismatch':
      return 'The Text column in the manifest is outdated for some rows. Save a new copy of the audio files to get the latest text.';
    case 'InvalidAudioFile':
      return 'The following audio files are not valid MP3 files.';
    case 'UnmatchedAudioFile':
      return 'There are extra files that are not listed in the manifest. Remove them and try again.';
    default: {
      throwIllegalValue(reason);
    }
  }
}

function InvalidEntries({
  entries,
}: {
  entries: InvalidAudioEntry[];
}): JSX.Element {
  return (
    <Callouts>
      {groupBy(entries, (entry) => entry.reason).map(
        ([reason, entriesWithReason]) => (
          <Callout key={reason} icon="Danger" color="danger">
            <div>
              <div>{invalidEntriesMessage(reason)}</div>
              <IdList>
                <code>
                  {unique(
                    entriesWithReason.map((entry) =>
                      'fileName' in entry ? entry.fileName : entry.key
                    )
                  ).join(', ')}
                </code>
              </IdList>
            </div>
          </Callout>
        )
      )}
    </Callouts>
  );
}

function ImportError({ error }: { error: AudioImportError }): JSX.Element {
  switch (error.type) {
    case 'file-not-on-usb-drive':
      return <P>{FILE_NOT_ON_USB_DRIVE_MESSAGE}</P>;
    case 'OpenFileError':
    case 'NotRegularFile':
    case 'ReadFileError':
      return <P>The file could not be read.</P>;
    case 'FileExceedsMaxSize':
      return <P>The file is too large.</P>;
    case 'InvalidZip':
      return <P>The file is not a valid zip file.</P>;
    case 'MissingManifest':
      return (
        <P>
          The file does not contain <code>manifest.csv</code>.
        </P>
      );
    case 'ManifestParseError':
      return <P>The manifest is not a valid CSV file.</P>;
    case 'ManifestEmpty':
      return <P>The manifest has no entries.</P>;
    case 'ManifestMissingColumns':
      return (
        <P>
          The manifest is missing required columns:{' '}
          <code>{error.columns.join(', ')}</code>
        </P>
      );
    case 'InvalidEntries':
      return <InvalidEntries entries={error.entries} />;
    default: {
      throwIllegalValue(error, 'type');
    }
  }
}

function LoadAudioFilesButton({
  electionId,
  languageCode,
  disabled,
}: {
  electionId: ElectionId;
  languageCode: LanguageCode;
  disabled: boolean;
}): JSX.Element {
  const usbDriveStatusQuery = getUsbDriveStatus.useQuery();
  const loadAudioFilesMutation = loadAudioFiles.useMutation();
  const [isWaitingForUsbDrive, setIsWaitingForUsbDrive] = useState(false);

  async function selectAndLoadFile(usbDriveMountpoint: string) {
    const dialogResult = await assertDefined(window.kiosk).showOpenDialog({
      properties: ['openFile'],
      defaultPath: usbDriveMountpoint,
      filters: [{ name: '', extensions: ['zip'] }],
    });
    const [filePath] = dialogResult.filePaths;
    if (!filePath) return;
    loadAudioFilesMutation.mutate({ electionId, languageCode, filePath });
  }

  useQueryChangeListener(usbDriveStatusQuery, {
    onChange: async (usbDriveStatus) => {
      if (isWaitingForUsbDrive && usbDriveStatus.status === 'mounted') {
        setIsWaitingForUsbDrive(false);
        await selectAndLoadFile(usbDriveStatus.mountpoint);
      }
    },
  });

  async function onPress() {
    if (usbDriveStatusQuery.data?.status === 'mounted') {
      await selectAndLoadFile(usbDriveStatusQuery.data.mountpoint);
    } else {
      setIsWaitingForUsbDrive(true);
    }
  }

  const result = loadAudioFilesMutation.data;
  const closeResultModal = loadAudioFilesMutation.reset;
  function closeNoUsbDriveModal() {
    setIsWaitingForUsbDrive(false);
  }

  return (
    <React.Fragment>
      <Button icon="Import" disabled={disabled} onPress={onPress}>
        Load Audio Files
      </Button>
      {loadAudioFilesMutation.isLoading && (
        <Modal
          centerContent
          content={
            <LoadingMessage>
              <Icons.Loading /> Loading audio files
            </LoadingMessage>
          }
        />
      )}
      {isWaitingForUsbDrive && (
        <Modal
          title="No USB Drive Detected"
          content={<P>Insert a USB drive to load audio files.</P>}
          actions={<Button onPress={closeNoUsbDriveModal}>Cancel</Button>}
          onOverlayClick={closeNoUsbDriveModal}
        />
      )}
      {result?.isErr() && (
        <Modal
          title="Failed to Load Audio Files"
          content={
            <ScrollingModalContent>
              <ImportError error={result.err()} />
            </ScrollingModalContent>
          }
          actions={<Button onPress={closeResultModal}>Close</Button>}
          onOverlayClick={closeResultModal}
        />
      )}
      {result?.isOk() && (
        <Modal
          title={
            result.ok().numLoaded === 0
              ? 'No Audio Files Loaded'
              : 'Audio Files Loaded'
          }
          content={
            <ScrollingModalContent>
              <Callouts>
                {result.ok().numLoaded > 0 && (
                  <Card>
                    <LabelledText label="Loaded Audio Files">
                      <LoadedCount>
                        {format.count(result.ok().numLoaded)}
                      </LoadedCount>
                    </LabelledText>
                  </Card>
                )}
                {result.ok().numRemoved > 0 && (
                  <Callout icon="Warning" color="warning">
                    Removed {format.count(result.ok().numRemoved)} existing
                    audio {pluralize('file', result.ok().numRemoved)} not
                    included in this ZIP file.
                  </Callout>
                )}
              </Callouts>
            </ScrollingModalContent>
          }
          actions={<Button onPress={closeResultModal}>Close</Button>}
          onOverlayClick={closeResultModal}
        />
      )}
    </React.Fragment>
  );
}

function AudioStatus({
  electionId,
  languageCode,
}: {
  electionId: ElectionId;
  languageCode: LanguageCode;
}): JSX.Element | null {
  const getAudioStringsQuery = getAudioStrings.useQuery(
    electionId,
    languageCode
  );
  if (!getAudioStringsQuery.isSuccess) {
    return null;
  }
  const strings = getAudioStringsQuery.data;
  const numLoaded = strings.filter((string) => string.hasAudioClip).length;
  if (numLoaded === 0) {
    return (
      <StatusLine>
        <Icons.Circle color="neutral" />
        <span>No audio loaded</span>
      </StatusLine>
    );
  }
  return (
    <StatusLine>
      {numLoaded < strings.length ? (
        <Icons.Warning color="warning" />
      ) : (
        <Icons.Done color="success" />
      )}
      <span>
        {format.count(numLoaded)}/{format.count(strings.length)} loaded
      </span>
    </StatusLine>
  );
}

function StringAudioClipPlayer({
  electionId,
  languageCode,
  stringKey,
}: {
  electionId: ElectionId;
  languageCode: LanguageCode;
  stringKey: string;
}): JSX.Element {
  const getAudioClipQuery = getAudioClip.useQuery(
    electionId,
    languageCode,
    stringKey
  );
  return <AudioClipPlayer audioData={getAudioClipQuery.data ?? undefined} />;
}

interface SearchableAudioString {
  string: AudioString;
  plainText: string;
  englishPlainText: string;
}

function matchesSearch(
  searchableString: SearchableAudioString,
  search: string
): boolean {
  const normalizedSearch = search.trim().toLowerCase();
  const { string } = searchableString;
  return (
    string.key.toLowerCase().includes(normalizedSearch) ||
    string.context.toLowerCase().includes(normalizedSearch) ||
    searchableString.plainText.toLowerCase().includes(normalizedSearch) ||
    searchableString.englishPlainText.toLowerCase().includes(normalizedSearch)
  );
}

function AudioViewer({
  electionId,
  languageCode,
}: {
  electionId: ElectionId;
  languageCode: LanguageCode;
}): JSX.Element | null {
  const getAudioStringsQuery = getAudioStrings.useQuery(
    electionId,
    languageCode
  );
  const [selectedKey, setSelectedKey] = useState<string>();
  const [search, setSearch] = useState('');
  const searchableStrings = useMemo(
    () =>
      (getAudioStringsQuery.data ?? []).map(
        (string): SearchableAudioString => ({
          string,
          plainText: plainText(string.key, string.text ?? ''),
          englishPlainText: plainText(string.key, string.englishText),
        })
      ),
    [getAudioStringsQuery.data]
  );

  if (!getAudioStringsQuery.isSuccess) {
    return null;
  }
  const strings = getAudioStringsQuery.data;
  const filteredStrings = searchableStrings.filter((searchableString) =>
    matchesSearch(searchableString, search)
  );
  const selectedString =
    strings.find((string) => string.key === selectedKey) ?? strings[0];
  const hasAnyAudio = strings.some((string) => string.hasAudioClip);

  return (
    <Container>
      <ListColumn>
        <StringSearch value={search} onChange={setSearch} />
        <ListBox aria-label="Strings">
          {filteredStrings.length === 0 && (
            <div style={{ padding: '1rem' }}>No matches</div>
          )}
          <EntityList.Items>
            {filteredStrings.map((searchableString) => (
              <EntityList.Item
                id={searchableString.string.key}
                key={searchableString.string.key}
                onSelect={setSelectedKey}
                selected={searchableString.string.key === selectedString?.key}
              >
                <ItemText>
                  <EntityList.Caption>
                    {searchableString.string.context}
                  </EntityList.Caption>
                  <ItemLabel>{searchableString.englishPlainText}</ItemLabel>
                </ItemText>
                {(!searchableString.string.text ||
                  (hasAnyAudio && !searchableString.string.hasAudioClip)) && (
                  <Icons.Warning color="warning" />
                )}
              </EntityList.Item>
            ))}
          </EntityList.Items>
        </ListBox>
      </ListColumn>
      {selectedString && (
        <DetailPanel key={selectedString.key}>
          <div>
            <DetailHeading>{selectedString.context}</DetailHeading>
            <StringKey>{selectedString.key}</StringKey>
          </div>
          {!selectedString.text && (
            <Callout icon="Warning" color="warning">
              Translation missing
            </Callout>
          )}
          {selectedString.text &&
            !selectedString.hasAudioClip &&
            hasAnyAudio && (
              <Callout icon="Warning" color="warning">
                Audio missing
              </Callout>
            )}
          <Card>
            <TextCardLabel>Text</TextCardLabel>
            {selectedString.text ? (
              <StringText
                stringKey={selectedString.key}
                text={selectedString.text}
                lang={languageCode}
              />
            ) : (
              <span>-</span>
            )}
          </Card>
          <Card>
            <TextCardLabel>Audio</TextCardLabel>
            {selectedString.hasAudioClip ? (
              <StringAudioClipPlayer
                electionId={electionId}
                languageCode={languageCode}
                stringKey={selectedString.key}
              />
            ) : (
              <span>-</span>
            )}
          </Card>
        </DetailPanel>
      )}
    </Container>
  );
}

function LanguageAudio({
  electionId,
  languageCodes,
  isLocked,
}: {
  electionId: ElectionId;
  languageCodes: LanguageCode[];
  isLocked: boolean;
}): JSX.Element {
  const [selectedLanguageCode, setSelectedLanguageCode] = useState(
    assertDefined(languageCodes[0])
  );
  return (
    <FixedViewport>
      <TopRow>
        <PickerRow>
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
          <AudioStatus
            electionId={electionId}
            languageCode={selectedLanguageCode}
          />
        </PickerRow>
        <Actions>
          <SaveAudioFilesButton
            electionId={electionId}
            languageCode={selectedLanguageCode}
          />
          <LoadAudioFilesButton
            electionId={electionId}
            languageCode={selectedLanguageCode}
            disabled={isLocked}
          />
        </Actions>
      </TopRow>
      <AudioViewer
        key={selectedLanguageCode}
        electionId={electionId}
        languageCode={selectedLanguageCode}
      />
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
  const electionPackage = getElectionPackageQuery.data;
  if (electionPackage?.status === 'loaded') {
    return <Redirect to={routerPaths.electionDefinitionInfo(electionId)} />;
  }
  const isLocked = !!electionPackage && electionPackage.status !== 'failed';
  const languageCodes = electionInfo.languageCodes.toSorted(languageSort);

  return (
    <ElectionDefinitionNavigationScreen
      electionId={electionId}
      title="Audio"
      noPadding
    >
      <LanguageAudio
        electionId={electionId}
        languageCodes={languageCodes}
        isLocked={isLocked}
      />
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
