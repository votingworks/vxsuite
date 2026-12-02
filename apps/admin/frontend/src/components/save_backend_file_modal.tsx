import React, { useContext } from 'react';
import { assert, throwIllegalValue, assertDefined } from '@votingworks/basics';
import {
  isElectionManagerAuth,
  isSystemAdministratorAuth,
} from '@votingworks/utils';
import type { ExportDataResult } from '@votingworks/admin-backend';

import {
  Button,
  LoadingButton,
  Modal,
  P,
  Font,
  userReadableMessageFromExportDataError,
} from '@votingworks/ui';

import type { MutationStatus } from '@tanstack/react-query';
import { AppContext } from '../contexts/app_context.ts';

export interface SaveBackendFileModalProps {
  saveFileStatus: MutationStatus;
  saveFile: (input: { filename: string }) => void;
  saveFileResult?: ExportDataResult;
  resetSaveFileResult: () => void;
  onClose: () => void;
  /**
   * Title case name for the type of file being saved, e.g. "Batch Results".
   */
  fileTypeTitle: string;
  /**
   * Lowercase name for the type of file being saved, e.g. "batch results".
   */
  fileType: string;
  /**
   * The name of the file to be saved.
   */
  filename: string;
}

export function SaveBackendFileModal({
  saveFileStatus,
  saveFile,
  saveFileResult,
  resetSaveFileResult,
  onClose: onCloseProp,
  fileTypeTitle,
  fileType,
  filename,
}: SaveBackendFileModalProps): JSX.Element {
  const { usbDriveStatus, auth } = useContext(AppContext);
  assert(isElectionManagerAuth(auth) || isSystemAdministratorAuth(auth));

  function onClose() {
    resetSaveFileResult();
    onCloseProp();
  }

  if (saveFileStatus === 'idle' || saveFileStatus === 'loading') {
    const isSaving = saveFileStatus === 'loading';
    const confirmModal = (
      <Modal
        title={`Save ${fileTypeTitle}`}
        content={
          <P>
            Save the {fileType} as <Font weight="bold">{filename}</Font> on the
            inserted USB drive?
          </P>
        }
        onOverlayClick={isSaving ? undefined : onClose}
        actions={
          <React.Fragment>
            {isSaving ? (
              <LoadingButton variant="primary">Saving...</LoadingButton>
            ) : (
              <Button variant="primary" onPress={() => saveFile({ filename })}>
                Save
              </Button>
            )}
            <Button onPress={onClose} disabled={isSaving}>
              Cancel
            </Button>
          </React.Fragment>
        }
      />
    );
    if (isSaving) {
      return confirmModal;
    }

    switch (usbDriveStatus.status) {
      case 'no_drive':
      case 'ejected':
      case 'error':
        return (
          <Modal
            title="No USB Drive Detected"
            content={
              <P>
                Insert a USB drive where you would like to save the {fileType}.
              </P>
            }
            onOverlayClick={onClose}
            actions={<Button onPress={onClose}>Cancel</Button>}
          />
        );
      case 'mounted':
        return confirmModal;
      default:
        throwIllegalValue(usbDriveStatus, 'status');
    }
  }

  if (saveFileStatus === 'success' && assertDefined(saveFileResult).isOk()) {
    return (
      <Modal
        title={`${fileTypeTitle} Saved`}
        content={
          <P>
            {fileType.charAt(0).toUpperCase() + fileType.slice(1)} successfully
            saved to the inserted USB drive.
          </P>
        }
        onOverlayClick={onClose}
        actions={<Button onPress={onClose}>Close</Button>}
      />
    );
  }

  const errorMessage = (() => {
    if (saveFileStatus === 'error') {
      return 'Unknown API Error.';
    }

    assert(saveFileStatus === 'success');
    assert(saveFileResult && saveFileResult.isErr());
    return userReadableMessageFromExportDataError(saveFileResult.err().type);
  })();

  return (
    <Modal
      title={`${fileTypeTitle} Not Saved`}
      content={
        <P>
          Failed to save {fileType}. {errorMessage}
        </P>
      }
      onOverlayClick={onClose}
      actions={<Button onPress={onClose}>Close</Button>}
    />
  );
}
