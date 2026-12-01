import React from 'react';
import type {
  UsbDriveEntry,
  UsbDriveFileSelector,
  UsbDrivePathError,
} from '@votingworks/backend';
import { assertDefined, throwIllegalValue } from '@votingworks/basics';
import { format } from '@votingworks/utils';
import { Button } from './button.js';
import { Icons } from './icons.js';
import { Modal, ModalWidth } from './modal.js';
import { SegmentedButton } from './segmented_button.js';
import { styled } from './styled.js';
import { Caption, Font, P } from './typography.js';
import type { UsbDriveFilesReactQueryApi } from './usb_drive_files_api.js';

/** An entry the user can select, i.e. not a directory to navigate into. */
export type SelectableUsbDriveEntry = Exclude<
  UsbDriveEntry,
  { type: 'directory' }
>;

export interface UsbFilePickerModalProps {
  api: UsbDriveFilesReactQueryApi;
  title: string;
  selector: UsbDriveFileSelector;
  onSelect: (entry: SelectableUsbDriveEntry) => void;
  onCancel: () => void;
}

type View = 'search' | 'browse';

const ViewArea = styled.div`
  display: flex;
  flex-direction: column;
  height: 55vh;
`;

const EntryList = styled.div`
  display: flex;
  flex: 1;
  flex-direction: column;
  gap: 0.5rem;
  min-height: 0;
  overflow-y: auto;
  margin-top: 0.5rem;

  button {
    justify-content: start;
    text-align: left;
  }
`;

const BreadcrumbBar = styled.div`
  align-items: center;
  display: flex;
  flex-wrap: wrap;
  gap: 0.25rem;
  margin-top: 0.5rem;
`;

function pathErrorMessage(error: UsbDrivePathError): string {
  switch (error) {
    case 'no-usb-drive':
      return 'No USB drive detected.';
    case 'invalid-path':
    case 'not-found':
    case 'not-directory':
      return 'This folder is no longer available on the USB drive.';
    case 'permission-denied':
      return 'Unable to read this folder on the USB drive.';
    default:
      throwIllegalValue(error);
  }
}

function entryDetail(entry: SelectableUsbDriveEntry): string {
  switch (entry.type) {
    case 'file':
      return `${format.bytes(entry.size)}, ${format.localeShortDateAndTime(
        entry.mtime
      )}`;
    case 'cast-vote-record-export':
      return [
        entry.isTestMode ? 'Test' : 'Official',
        `${format.count(entry.cvrCount)} CVRs`,
        format.localeShortDateAndTime(entry.exportTimestamp),
      ].join(', ');
    default:
      throwIllegalValue(entry, 'type');
  }
}

function SelectableEntryButton({
  entry,
  isSelected,
  showPath,
  onPress,
}: {
  entry: SelectableUsbDriveEntry;
  isSelected: boolean;
  showPath: boolean;
  onPress: (entry: SelectableUsbDriveEntry) => void;
}): JSX.Element {
  return (
    <Button
      icon={entry.type === 'file' ? 'File' : 'Folder'}
      variant={isSelected ? 'primary' : 'neutral'}
      fill={isSelected ? 'filled' : 'outlined'}
      onPress={onPress}
      value={entry}
    >
      <span>
        <Font weight="semiBold">{entry.name}</Font>
        <br />
        <Caption>
          {showPath ? `${entry.relativePath} · ` : ''}
          {entryDetail(entry)}
        </Caption>
      </span>
    </Button>
  );
}

function SearchView({
  api,
  selector,
  selected,
  onSelectEntry,
}: {
  api: UsbDriveFilesReactQueryApi;
  selector: UsbDriveFileSelector;
  selected?: SelectableUsbDriveEntry;
  onSelectEntry: (entry: SelectableUsbDriveEntry) => void;
}): JSX.Element {
  const searchQuery = api.searchUsbDrive.useQuery({ selector });

  if (!searchQuery.isSuccess) {
    return (
      <EntryList>
        <P>
          <Icons.Loading /> Searching USB drive…
        </P>
      </EntryList>
    );
  }
  if (searchQuery.data.isErr()) {
    return (
      <EntryList>
        <P>{pathErrorMessage(searchQuery.data.err())}</P>
      </EntryList>
    );
  }

  const { entries, truncated } = searchQuery.data.ok();
  return (
    <EntryList>
      {entries.length === 0 && (
        <P>No matches found. Use Browse to look elsewhere on the drive.</P>
      )}
      {entries.map(
        (entry) =>
          entry.type !== 'directory' && (
            <SelectableEntryButton
              key={entry.relativePath}
              entry={entry}
              isSelected={selected?.relativePath === entry.relativePath}
              showPath
              onPress={onSelectEntry}
            />
          )
      )}
      {truncated && (
        <Caption>Showing the first {entries.length} matches.</Caption>
      )}
    </EntryList>
  );
}

function BrowseView({
  api,
  selector,
  selected,
  onSelectEntry,
}: {
  api: UsbDriveFilesReactQueryApi;
  selector: UsbDriveFileSelector;
  selected?: SelectableUsbDriveEntry;
  onSelectEntry: (entry: SelectableUsbDriveEntry) => void;
}): JSX.Element {
  const [pathSegments, setPathSegments] = React.useState<string[]>([]);
  const listQuery = api.listUsbDriveDirectory.useQuery({
    relativePath: pathSegments.join('/'),
    selector,
  });

  const breadcrumbs = (
    <BreadcrumbBar>
      <Button
        icon="UsbDrive"
        fill="transparent"
        onPress={() => setPathSegments([])}
      >
        USB Drive
      </Button>
      {pathSegments.map((segment, i) => (
        <React.Fragment key={pathSegments.slice(0, i + 1).join('/')}>
          /
          <Button
            fill="transparent"
            onPress={() => setPathSegments(pathSegments.slice(0, i + 1))}
          >
            {segment}
          </Button>
        </React.Fragment>
      ))}
    </BreadcrumbBar>
  );

  if (!listQuery.isSuccess) {
    return (
      <React.Fragment>
        {breadcrumbs}
        <EntryList>
          <P>
            <Icons.Loading /> Loading…
          </P>
        </EntryList>
      </React.Fragment>
    );
  }
  if (listQuery.data.isErr()) {
    return (
      <React.Fragment>
        {breadcrumbs}
        <EntryList>
          <P>{pathErrorMessage(listQuery.data.err())}</P>
        </EntryList>
      </React.Fragment>
    );
  }

  const listedEntries = listQuery.data.ok();
  const entries = [
    ...listedEntries.filter((e) => e.type === 'directory'),
    ...listedEntries.filter((e) => e.type !== 'directory'),
  ];

  return (
    <React.Fragment>
      {breadcrumbs}
      <EntryList>
        {entries.length === 0 && <P>This folder has no matching items.</P>}
        {entries.map((entry) =>
          entry.type === 'directory' ? (
            <Button
              key={entry.relativePath}
              icon="Folder"
              fill="outlined"
              onPress={() => setPathSegments([...pathSegments, entry.name])}
            >
              {entry.name}
            </Button>
          ) : (
            <SelectableEntryButton
              key={entry.relativePath}
              entry={entry}
              isSelected={selected?.relativePath === entry.relativePath}
              showPath={false}
              onPress={onSelectEntry}
            />
          )
        )}
      </EntryList>
    </React.Fragment>
  );
}

/** Lets the user pick a file or export from the mounted USB drive. */
export function UsbFilePickerModal({
  api,
  title,
  selector,
  onSelect,
  onCancel,
}: UsbFilePickerModalProps): JSX.Element {
  const [view, setView] = React.useState<View>('search');
  const [selected, setSelected] = React.useState<SelectableUsbDriveEntry>();

  function changeView(newView: View) {
    setView(newView);
    setSelected(undefined);
  }

  return (
    <Modal
      title={title}
      modalWidth={ModalWidth.Wide}
      content={
        <React.Fragment>
          <SegmentedButton
            label="View"
            hideLabel
            options={[
              { id: 'search', label: 'Found on USB Drive', icon: 'Search' },
              { id: 'browse', label: 'Browse', icon: 'Folder' },
            ]}
            selectedOptionId={view}
            onChange={changeView}
          />
          <ViewArea>
            {view === 'search' ? (
              <SearchView
                api={api}
                selector={selector}
                selected={selected}
                onSelectEntry={setSelected}
              />
            ) : (
              <BrowseView
                api={api}
                selector={selector}
                selected={selected}
                onSelectEntry={setSelected}
              />
            )}
          </ViewArea>
        </React.Fragment>
      }
      actions={
        <React.Fragment>
          <Button
            variant="primary"
            icon="Done"
            disabled={!selected}
            onPress={() => onSelect(assertDefined(selected))}
          >
            Select
          </Button>
          <Button onPress={onCancel}>Cancel</Button>
        </React.Fragment>
      }
    />
  );
}
