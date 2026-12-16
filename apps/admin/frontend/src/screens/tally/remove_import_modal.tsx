import { Button, Font, Modal, P } from '@votingworks/ui';
import type { CastVoteRecordFileRecord as CvrImport } from '@votingworks/admin-backend';
import { format } from '@votingworks/utils';

import React from 'react';
import * as api from '../../api.ts';

export interface RemoveImportModalProps {
  close: VoidFunction;
  cvrImport: CvrImport;
}

function removalSummary(nCvrs: number, nCvrsToDelete: number): string {
  if (nCvrs === 0) {
    return [
      'No CVRs will be deleted and tallies will not change.',
      'This file has no CVRs.',
    ].join(' ');
  }

  const nCvrsToKeep = nCvrs - nCvrsToDelete;

  if (nCvrsToKeep === 0) {
    return [
      `The ${format.count(nCvrs)} ${nCvrs === 1 ? 'CVR' : 'CVRs'} loaded from`,
      'this file will be permanently deleted and their tallies will be removed',
      'from reports.',
    ].join(' ');
  }

  if (nCvrsToDelete === 0) {
    return [
      'No CVRs will be deleted and tallies will not change.',
      nCvrs === 1
        ? 'The CVR in this file was'
        : `All ${format.count(nCvrs)} CVRs in this file were`,
      'also loaded from another file.',
    ].join(' ');
  }

  return [
    `${format.count(nCvrsToDelete)} of the ${format.count(nCvrs)} CVRs loaded from`,
    'this file will be permanently deleted and their tallies will be removed',
    'from reports.',
    nCvrsToKeep === 1
      ? 'The other CVR was'
      : `The other ${format.count(nCvrsToKeep)} CVRs were`,
    'also loaded from another file and will be kept.',
  ].join(' ');
}

export function RemoveImportModal(
  props: RemoveImportModalProps
): JSX.Element | null {
  const { cvrImport, close } = props;

  const nCvrsToDeleteQuery = api.getNumCvrsNotInOtherCvrFiles.useQuery({
    fileId: cvrImport.id,
  });
  const mutation = api.deleteCvrFile.useMutation();
  const deleting = mutation.status === 'loading';

  if (!nCvrsToDeleteQuery.isSuccess) return null;

  function remove() {
    mutation.mutate({ fileId: cvrImport.id }, { onSuccess: close });
  }

  const deleteButton = (
    <Button
      disabled={deleting}
      icon={deleting ? 'Loading' : 'Trash'}
      onPress={remove}
      variant={deleting ? 'neutral' : 'danger'}
    >
      {deleting ? 'Removing' : 'Remove'}
    </Button>
  );

  const cancelButton = (
    <Button onPress={close} disabled={deleting}>
      Cancel
    </Button>
  );

  const scannerIds = cvrImport.scannerIds.join(', ');
  const exportDate = format.localeShortDateAndTime(
    new Date(cvrImport.exportTimestamp)
  );

  return (
    <Modal
      title="Remove CVR File"
      content={
        <React.Fragment>
          <P>
            {removalSummary(cvrImport.numCvrsImported, nCvrsToDeleteQuery.data)}
          </P>
          <P>
            <Font weight="bold">Exported:</Font> {exportDate}
          </P>
          <P>
            <Font weight="bold">Scanners:</Font> {scannerIds}
          </P>
        </React.Fragment>
      }
      actions={
        <React.Fragment>
          {deleteButton}
          {cancelButton}
        </React.Fragment>
      }
      onOverlayClick={deleting ? undefined : close}
    />
  );
}
