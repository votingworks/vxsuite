import React, { useMemo, useState } from 'react';
import type {
  TranslatedString,
  TranslationsImportError,
  TranslationsImportWarning,
} from '@votingworks/admin-backend';
import { assertDefined, groupBy, throwIllegalValue } from '@votingworks/basics';
import { Link, Redirect, Route, Switch, useParams } from 'react-router-dom';
import type { ElectionInfo } from '@votingworks/election-definition-backend';
import { EntityList, FixedViewport } from '@votingworks/election-definition-ui';
import {
  type ElectionId,
  LanguageCode,
  type NonEnglishLanguageCode,
} from '@votingworks/types';
import {
  Button,
  Callout,
  cssThemedScrollbars,
  Modal,
  P,
  SearchSelect,
  Card,
  H1,
  Icons,
  LabelledText,
  styled,
  useQueryChangeListener,
} from '@votingworks/ui';
import {
  FILE_NOT_ON_USB_DRIVE_MESSAGE,
  format,
  generateFileTimeSuffix,
  SECTION_SEPARATOR,
} from '@votingworks/utils';
import pluralize from 'pluralize';
import {
  getCurrentInProgressElection,
  getElectionPackageRenderingStatus,
  getTranslations,
  getUsbDriveStatus,
  loadTranslationsFile,
  saveTranslationsFile,
} from '../api.ts';
import { SaveBackendFileModal } from '../components/save_backend_file_modal.tsx';
import { routerPaths } from '../router_paths.ts';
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

function importErrorMessage(error: TranslationsImportError): React.ReactNode {
  switch (error.type) {
    case 'file-not-on-usb-drive':
      return FILE_NOT_ON_USB_DRIVE_MESSAGE;
    case 'OpenFileError':
    case 'NotRegularFile':
    case 'ReadFileError':
      return 'The file could not be read.';
    case 'FileExceedsMaxSize':
      return 'The file is too large.';
    case 'ParseError':
      return 'The file is not a valid CSV file.';
    case 'Empty':
      return 'The file has no entries.';
    case 'MissingColumns':
      return `The file is missing required columns: ${error.columns.join(', ')}`;
    case 'DuplicateKey':
      return (
        <React.Fragment>
          The file has more than one row with the ID: <code>{error.key}</code>
        </React.Fragment>
      );
    default: {
      throwIllegalValue(error, 'type');
    }
  }
}

const LoadingMessage = styled(H1)`
  margin: 0;
`;

const LoadedCount = styled.div`
  font-size: 1.8rem;
  font-weight: ${(p) => p.theme.sizes.fontWeight.semiBold};
  line-height: 1.2;
`;

const LoadResult = styled.div`
  display: flex;
  flex-direction: column;
  gap: 0.5rem;
`;

const WarningIds = styled(Card)`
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

function WarningMessage({
  type,
  count,
}: {
  type: TranslationsImportWarning['type'];
  count: number;
}): JSX.Element {
  const translations = `${format.count(count)} ${pluralize('translation', count)}`;
  switch (type) {
    case 'InvalidKey':
      return (
        <div>
          Skipped {translations} where the ID was not found. They may have been
          removed from the election definition.
        </div>
      );
    case 'EnglishTextMismatch':
      return (
        <div>
          Skipped {translations} where the English text is outdated. Save a new
          copy of the translations file to get the latest English text.
        </div>
      );
    case 'TranslationCleared':
      return (
        <div>
          Deleted {translations} where the translation in the file was blank.
        </div>
      );
    default: {
      throwIllegalValue(type);
    }
  }
}

function WarningCallouts({
  warnings,
}: {
  warnings: TranslationsImportWarning[];
}): JSX.Element {
  return (
    <React.Fragment>
      {groupBy(warnings, (warning) => warning.type).map(
        ([type, warningsOfType]) => (
          <Callout key={type} icon="Warning" color="warning">
            <div>
              <WarningMessage type={type} count={warningsOfType.length} />
              <WarningIds>
                <code>
                  {warningsOfType.map((warning) => warning.key).join(', ')}
                </code>
              </WarningIds>
            </div>
          </Callout>
        )
      )}
    </React.Fragment>
  );
}

function LoadTranslationsButton({
  electionId,
  languageCode,
  disabled,
}: {
  electionId: ElectionId;
  languageCode: NonEnglishLanguageCode;
  disabled: boolean;
}): JSX.Element {
  const usbDriveStatusQuery = getUsbDriveStatus.useQuery();
  const loadTranslationsFileMutation = loadTranslationsFile.useMutation();
  const [isWaitingForUsbDrive, setIsWaitingForUsbDrive] = useState(false);

  async function selectAndLoadFile(usbDriveMountpoint: string) {
    const dialogResult = await assertDefined(window.kiosk).showOpenDialog({
      properties: ['openFile'],
      defaultPath: usbDriveMountpoint,
      filters: [{ name: '', extensions: ['csv'] }],
    });
    const [filePath] = dialogResult.filePaths;
    if (!filePath) return;
    loadTranslationsFileMutation.mutate({ electionId, languageCode, filePath });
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

  const result = loadTranslationsFileMutation.data;
  const closeResultModal = loadTranslationsFileMutation.reset;
  function closeNoUsbDriveModal() {
    setIsWaitingForUsbDrive(false);
  }

  return (
    <React.Fragment>
      <Button icon="Import" disabled={disabled} onPress={onPress}>
        Load Translations
      </Button>
      {loadTranslationsFileMutation.isLoading && (
        <Modal
          centerContent
          content={
            <LoadingMessage>
              <Icons.Loading /> Loading translations
            </LoadingMessage>
          }
        />
      )}
      {isWaitingForUsbDrive && (
        <Modal
          title="No USB Drive Detected"
          content={<P>Insert a USB drive to load a translations file.</P>}
          actions={<Button onPress={closeNoUsbDriveModal}>Cancel</Button>}
          onOverlayClick={closeNoUsbDriveModal}
        />
      )}
      {result?.isErr() && (
        <Modal
          title="Failed to Load Translations"
          content={<P>{importErrorMessage(result.err())}</P>}
          actions={<Button onPress={closeResultModal}>Close</Button>}
          onOverlayClick={closeResultModal}
        />
      )}
      {result?.isOk() && (
        <Modal
          title={
            result.ok().numLoaded === 0
              ? 'No Translations Loaded'
              : 'Translations Loaded'
          }
          content={
            <LoadResult>
              {result.ok().numLoaded > 0 && (
                <Card>
                  <LabelledText label="Loaded Translations">
                    <LoadedCount>
                      {format.count(result.ok().numLoaded)}
                    </LoadedCount>
                  </LabelledText>
                </Card>
              )}
              <WarningCallouts warnings={result.ok().warnings} />
            </LoadResult>
          }
          actions={<Button onPress={closeResultModal}>Close</Button>}
          onOverlayClick={closeResultModal}
        />
      )}
    </React.Fragment>
  );
}

interface SearchableString {
  string: TranslatedString;
  englishPlainText: string;
  translatedPlainText: string;
}

function toSearchableString(string: TranslatedString): SearchableString {
  return {
    string,
    englishPlainText: plainText(string.key, string.englishText),
    translatedPlainText: plainText(string.key, string.translatedText ?? ''),
  };
}

function matchesSearch(
  { string, englishPlainText, translatedPlainText }: SearchableString,
  search: string
): boolean {
  const normalizedSearch = search.trim().toLowerCase();
  return (
    string.key.toLowerCase().includes(normalizedSearch) ||
    string.context.toLowerCase().includes(normalizedSearch) ||
    englishPlainText.toLowerCase().includes(normalizedSearch) ||
    translatedPlainText.toLowerCase().includes(normalizedSearch)
  );
}

function TranslationsStatus({
  electionId,
  languageCode,
}: {
  electionId: ElectionId;
  languageCode: NonEnglishLanguageCode;
}): JSX.Element | null {
  const getTranslationsQuery = getTranslations.useQuery(
    electionId,
    languageCode
  );
  if (!getTranslationsQuery.isSuccess) {
    return null;
  }
  const strings = getTranslationsQuery.data;
  const numLoaded = strings.filter((string) => string.translatedText).length;
  if (numLoaded === 0) {
    return (
      <StatusLine>
        <Icons.Circle color="neutral" />
        <span>No translations loaded</span>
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

function TranslationsViewer({
  electionId,
  languageCode,
}: {
  electionId: ElectionId;
  languageCode: NonEnglishLanguageCode;
}): JSX.Element | null {
  const getTranslationsQuery = getTranslations.useQuery(
    electionId,
    languageCode
  );
  const [selectedKey, setSelectedKey] = useState<string>();
  const [search, setSearch] = useState('');
  const searchableStrings = useMemo(
    () => (getTranslationsQuery.data ?? []).map(toSearchableString),
    [getTranslationsQuery.data]
  );

  if (!getTranslationsQuery.isSuccess) {
    return null;
  }
  const strings = getTranslationsQuery.data;
  const filteredStrings = searchableStrings.filter((searchableString) =>
    matchesSearch(searchableString, search)
  );
  const selectedString =
    strings.find((string) => string.key === selectedKey) ?? strings[0];
  const hasAnyTranslations = strings.some((string) => string.translatedText);

  return (
    <Container>
      <ListColumn>
        <StringSearch value={search} onChange={setSearch} />
        <ListBox aria-label="Strings">
          {filteredStrings.length === 0 && (
            <div style={{ padding: '1rem' }}>No matches</div>
          )}
          <EntityList.Items>
            {filteredStrings.map(({ string, englishPlainText }) => (
              <EntityList.Item
                id={string.key}
                key={string.key}
                onSelect={setSelectedKey}
                selected={string.key === selectedString?.key}
              >
                <ItemText>
                  <EntityList.Caption>{string.context}</EntityList.Caption>
                  <ItemLabel>{englishPlainText}</ItemLabel>
                </ItemText>
                {hasAnyTranslations && !string.translatedText && (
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
          {!selectedString.translatedText && hasAnyTranslations && (
            <Callout icon="Warning" color="warning">
              Translation missing
            </Callout>
          )}
          <Card>
            <TextCardLabel>English</TextCardLabel>
            <StringText
              stringKey={selectedString.key}
              text={selectedString.englishText}
            />
          </Card>
          <Card>
            <TextCardLabel>Translation</TextCardLabel>
            {selectedString.translatedText ? (
              <StringText
                stringKey={selectedString.key}
                text={selectedString.translatedText}
                lang={languageCode}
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

function LanguageTranslations({
  electionId,
  languageCodes,
  defaultLanguageCode,
  isLocked,
}: {
  electionId: ElectionId;
  languageCodes: NonEnglishLanguageCode[];
  defaultLanguageCode: NonEnglishLanguageCode;
  isLocked: boolean;
}): JSX.Element {
  const [selectedLanguageCode, setSelectedLanguageCode] =
    useState(defaultLanguageCode);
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
          <TranslationsStatus
            electionId={electionId}
            languageCode={selectedLanguageCode}
          />
        </PickerRow>
        <Actions>
          <SaveTranslationsButton
            electionId={electionId}
            languageCode={selectedLanguageCode}
          />
          <LoadTranslationsButton
            electionId={electionId}
            languageCode={selectedLanguageCode}
            disabled={isLocked}
          />
        </Actions>
      </TopRow>
      <TranslationsViewer
        key={selectedLanguageCode}
        electionId={electionId}
        languageCode={selectedLanguageCode}
      />
    </FixedViewport>
  );
}

function TranslationsContent({
  electionInfo,
}: {
  electionInfo: ElectionInfo;
}): JSX.Element | null {
  const { electionId } = electionInfo;
  const getElectionPackageQuery =
    getElectionPackageRenderingStatus.useQuery(electionId);
  const languageCodes = Object.values(LanguageCode).filter(
    (code): code is NonEnglishLanguageCode =>
      code !== LanguageCode.ENGLISH && electionInfo.languageCodes.includes(code)
  );
  const [defaultLanguageCode] = languageCodes;

  if (!getElectionPackageQuery.isSuccess) {
    return null;
  }
  const electionPackage = getElectionPackageQuery.data;
  if (electionPackage?.status === 'loaded') {
    return <Redirect to={routerPaths.electionDefinitionInfo(electionId)} />;
  }
  const isLocked = !!electionPackage && electionPackage.status !== 'failed';

  return (
    <ElectionDefinitionNavigationScreen
      electionId={electionId}
      title="Translations"
      noPadding={Boolean(defaultLanguageCode)}
    >
      {defaultLanguageCode ? (
        <LanguageTranslations
          electionId={electionId}
          languageCodes={languageCodes}
          defaultLanguageCode={defaultLanguageCode}
          isLocked={isLocked}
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
