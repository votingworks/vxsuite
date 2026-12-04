/// <reference types="kiosk-browser" />
import React, { useContext } from 'react';
import { Modal, Button, P, LoadingButton, styled } from '@votingworks/ui';

import {
  isElectionManagerAuth,
  isSystemAdministratorAuth,
} from '@votingworks/utils';
import { assert, assertDefined, throwIllegalValue } from '@votingworks/basics';

import type {
  ImportElectionResultsReportingError,
  ManualResultsVotingMethod,
} from '@votingworks/admin-backend';
import type { BallotStyleGroupId } from '@votingworks/types';
import { AppContext } from '../../contexts/app_context.ts';
import { importElectionResultsReportingFile } from '../../api.ts';

const Content = styled.div`
  overflow: hidden;
`;

function errorCodeToMessage(
  errorCode: ImportElectionResultsReportingError
): string {
  switch (errorCode.type) {
    case 'parsing-failed':
      return 'File is unreadable. Try exporting it again.';
    case 'conversion-failed':
      return 'File is not a valid Election Results Reporting CDF file. Please ensure you are using the correct file format.';
    default: {
      throwIllegalValue(errorCode);
    }
  }
}

export interface Props {
  onClose: () => void;
  ballotStyleGroupId: BallotStyleGroupId;
  precinctId: string; // Precinct ID type?
  votingMethod: ManualResultsVotingMethod;
}

export function ImportElectionsResultReportingFileModal({
  onClose,
  ballotStyleGroupId,
  precinctId,
  votingMethod,
}: Props): JSX.Element | null {
  const { usbDriveStatus, electionDefinition, auth } = useContext(AppContext);
  const importElectionResultReportingFileMutation =
    importElectionResultsReportingFile.useMutation();
  const usbDriveMountpoint =
    usbDriveStatus.status === 'mounted' ? usbDriveStatus.mountpoint : undefined;

  assert(electionDefinition);
  assert(isElectionManagerAuth(auth) || isSystemAdministratorAuth(auth));

  function handleImportElectionResultReportingFile(path: string) {
    const filepath = path;
    importElectionResultReportingFileMutation.mutate({
      precinctId,
      ballotStyleGroupId,
      votingMethod,
      filepath,
    });
  }

  async function onSelectFile(): Promise<void> {
    const dialogResult = await assertDefined(window.kiosk).showOpenDialog({
      properties: ['openFile'],
      defaultPath: usbDriveMountpoint,
      filters: [
        {
          name: '',
          extensions: ['json'],
        },
      ],
    });
    if (dialogResult.canceled) {
      onClose();
      return;
    }
    const selectedPath = dialogResult.filePaths[0];
    // @coverage-defer
    if (selectedPath) {
      handleImportElectionResultReportingFile(selectedPath);
    }
  }

  function errorContents(message: string) {
    return (
      <Modal
        title="Failed to Import Results"
        content={<P>{message}</P>}
        onOverlayClick={onClose}
        actions={<Button onPress={onClose}>Close</Button>}
      />
    );
  }

  if (importElectionResultReportingFileMutation.isSuccess) {
    const result = importElectionResultReportingFileMutation.data;

    // Handle expected errors
    if (result.isErr()) {
      return errorContents(errorCodeToMessage(result.err()));
    }

    return (
      <Modal
        title="Results Imported"
        onOverlayClick={onClose}
        actions={<Button onPress={onClose}>Close</Button>}
      />
    );
  }

  const isImporting = importElectionResultReportingFileMutation.isLoading;
  const importModal = (
    <Modal
      title="Import Results File"
      content={
        <Content>
          <P>
            Results may be imported as an Election Results Reporting Common Data
            Format (ERR CDF) file. Choose an ERR CDF file to import.
          </P>
        </Content>
      }
      onOverlayClick={isImporting ? undefined : onClose}
      actions={
        <React.Fragment>
          {isImporting ? (
            <LoadingButton>Importing...</LoadingButton>
          ) : (
            <Button onPress={onSelectFile}>Select File…</Button>
          )}
          <Button onPress={onClose} disabled={isImporting}>
            Cancel
          </Button>
        </React.Fragment>
      }
    />
  );
  if (isImporting) {
    return importModal;
  }

  switch (usbDriveStatus.status) {
    case 'no_drive':
    case 'ejected':
    case 'error':
      return (
        <Modal
          title="No USB Drive Detected"
          content={<P>Insert a USB drive in order to import a results file.</P>}
          onOverlayClick={onClose}
          actions={<Button onPress={onClose}>Cancel</Button>}
        />
      );
    case 'mounted':
      return importModal;
    default:
      throwIllegalValue(usbDriveStatus, 'status');
  }
}
