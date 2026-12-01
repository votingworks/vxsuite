import React, { useContext, useState } from 'react';

import {
  isElectionManagerAuth,
  isSystemAdministratorAuth,
} from '@votingworks/utils';
import { assert, assertDefined, throwIllegalValue } from '@votingworks/basics';
import type {
  AddCastVoteRecordFileInput,
  CastVoteRecordFileRecord as CvrImport,
  CastVoteRecordFileMetadata as CvrExport,
  CvrFileImportInfo,
  ImportCastVoteRecordsError,
  CvrFileMode,
} from '@votingworks/admin-backend';
import { Button, UsbFilePickerModal } from '@votingworks/ui';
import type { ElectionDefinition } from '@votingworks/types';

import { AppContext } from '../../contexts/app_context.js';
import * as api from '../../api.js';

export type ImportFn = (input: AddCastVoteRecordFileInput) => void;

function importPath(input: AddCastVoteRecordFileInput): string {
  return 'path' in input ? input.path : input.usbDriveRelativePath;
}

export type CvrImporter =
  | {
      state: 'duplicate';
      electionDefinition: ElectionDefinition;
      existingImports: ExistingImports;
      manualImportButton?: undefined;
      result: CvrFileImportInfo;
      reset: () => void;
      usbExports: CvrExport[];
    }
  | {
      state: 'error';
      electionDefinition: ElectionDefinition;
      errorMessage: string;
      existingImports: ExistingImports;
      manualImportButton?: undefined;
      filename: string;
      reset: () => void;
      usbExports: CvrExport[];
    }
  | {
      state: 'importing';
      electionDefinition: ElectionDefinition;
      existingImports: ExistingImports;
      manualImportButton: React.ReactNode;
      path: string;
      usbExports: CvrExport[];
    }
  | {
      state: 'init';
      electionDefinition: ElectionDefinition;
      existingImports: ExistingImports;
      import: ImportFn;
      manualImportButton: React.ReactNode;
      usbExports: CvrExport[];
    }
  | {
      state: 'loading';
      manualImportButton?: undefined;
    }
  | {
      state: 'noUsb';
      electionDefinition: ElectionDefinition;
      existingImports: ExistingImports;
      manualImportButton?: undefined;
    }
  | {
      state: 'success';
      electionDefinition: ElectionDefinition;
      existingImports: ExistingImports;
      import: ImportFn;
      manualImportButton: React.ReactNode;
      reset: () => void;
      result: CvrFileImportInfo;
      usbExports: CvrExport[];
    };

export interface ExistingImports {
  imports: CvrImport[];
  mode: CvrFileMode;
}

export function useCvrImporter(): CvrImporter {
  const { usbDriveStatus, electionDefinition, auth } = useContext(AppContext);

  assert(electionDefinition);
  // @coverage-defer
  assert(isElectionManagerAuth(auth) || isSystemAdministratorAuth(auth));

  const imports = api.getCastVoteRecordFiles.useQuery();
  const cvrMode = api.getCastVoteRecordFileMode.useQuery();
  const usbExports = api.listCastVoteRecordFilesOnUsb.useQuery(usbDriveStatus);

  const importMutation = api.addCastVoteRecordFile.useMutation();

  if (!imports.isSuccess || !cvrMode.isSuccess) {
    return { state: 'loading' };
  }

  const existingImports: ExistingImports = {
    imports: imports.data,
    mode: cvrMode.data,
  };

  if (
    usbDriveStatus.status === 'no_drive' ||
    usbDriveStatus.status === 'ejected' ||
    usbDriveStatus.status === 'error'
  ) {
    return {
      state: 'noUsb',
      electionDefinition,
      existingImports,
    };
  }

  if (!usbExports.isSuccess) {
    return { state: 'loading' };
  }

  if (importMutation.status === 'loading') {
    return {
      state: 'importing',
      electionDefinition,
      existingImports,
      manualImportButton: (
        <ManualImportButton disabled importFn={importMutation.mutate} />
      ),
      path: importPath(assertDefined(importMutation.variables)),
      usbExports: usbExports.data,
    };
  }

  if (importMutation.status === 'success') {
    if (importMutation.data.isErr()) {
      return {
        state: 'error',
        electionDefinition,
        errorMessage: errorMessage(importMutation.data.err()),
        existingImports,
        filename: importPath(assertDefined(importMutation.variables)),
        reset: importMutation.reset,
        usbExports: usbExports.data,
      };
    }

    const result = importMutation.data.ok();

    if (result.wasExistingFile) {
      return {
        state: 'duplicate',
        electionDefinition,
        existingImports,
        reset: importMutation.reset,
        result,
        usbExports: usbExports.data,
      };
    }

    return {
      state: 'success',
      electionDefinition,
      existingImports,
      import: importMutation.mutate,
      manualImportButton: (
        <ManualImportButton importFn={importMutation.mutate} />
      ),
      reset: importMutation.reset,
      result,
      usbExports: usbExports.data,
    };
  }

  return {
    state: 'init',
    electionDefinition,
    existingImports,
    import: importMutation.mutate,
    manualImportButton: <ManualImportButton importFn={importMutation.mutate} />,
    usbExports: usbExports.data,
  };
}

function ManualImportButton(props: { disabled?: boolean; importFn: ImportFn }) {
  const { disabled, importFn } = props;
  const [isPickerOpen, setIsPickerOpen] = useState(false);

  return (
    <React.Fragment>
      <Button disabled={disabled} onPress={() => setIsPickerOpen(true)}>
        Select CVR Export Manually…
      </Button>
      {isPickerOpen && (
        <UsbFilePickerModal
          api={api.usbDriveFilesApi}
          title="Select CVR Export"
          selector={{ type: 'cast-vote-record-export' }}
          onSelect={(entry) => {
            setIsPickerOpen(false);
            importFn({ usbDriveRelativePath: entry.relativePath });
          }}
          onCancel={() => setIsPickerOpen(false)}
        />
      )}
    </React.Fragment>
  );
}

export function errorMessage(err: ImportCastVoteRecordsError): string {
  // @coverage-exclude: mostly trivial error mapping
  switch (err.type) {
    case 'authentication-error': {
      return (
        'Unable to authenticate cast vote records. Try exporting them ' +
        'from the scanner again.'
      );
    }

    case 'ballot-id-already-exists-with-different-data': {
      return (
        `Found a cast vote record at index ${err.index} that has the ` +
        'same ballot ID as a previously imported cast vote record, but with ' +
        'different data.'
      );
    }

    case 'invalid-mode': {
      return {
        official:
          'You are currently tabulating official results but the selected ' +
          'cast vote record export contains test results.',

        test:
          'You are currently tabulating test results but the selected ' +
          'cast vote record export contains official results.',
      }[err.currentMode];
    }

    case 'invalid-cast-vote-record': {
      const msgBase = `Found an invalid cast vote record at index ${err.index}.`;
      const msgDetail = (() => {
        switch (err.subType) {
          case 'ballot-style-not-found': {
            return 'The record references a ballot style that does not exist.';
          }
          case 'batch-id-not-found': {
            return 'The record references a batch ID that does not exist.';
          }
          case 'contest-not-found': {
            return 'The record references a contest that does not exist.';
          }
          case 'contest-option-not-found': {
            return 'The record references a contest option that does not exist.';
          }
          case 'election-mismatch': {
            return 'The record references the wrong election.';
          }
          case 'image-not-found': {
            return 'The record references an image that does not exist.';
          }
          case 'image-read-error': {
            return 'The record references an image that could not be read.';
          }
          case 'incorrect-image-hash': {
            return 'The record references an image with an incorrect hash.';
          }
          case 'incorrect-layout-file-hash': {
            return 'The record references a layout file with an incorrect hash.';
          }
          case 'invalid-ballot-image-field': {
            return 'The record contains an incorrectly formatted ballot image field.';
          }
          case 'invalid-ballot-sheet-id': {
            return 'The record contains an incorrectly formatted ballot sheet ID.';
          }
          case 'invalid-write-in-field': {
            return 'The record contains an incorrectly formatted write-in field.';
          }
          case 'layout-file-not-found': {
            return 'The record references a layout file that does not exist.';
          }
          case 'layout-file-parse-error': {
            return 'The record references a layout file that could not be parsed.';
          }
          case 'layout-file-read-error': {
            return 'The record references a layout file that could not be read.';
          }
          case 'no-current-snapshot': {
            return (
              'The record does not contain a current snapshot of the ' +
              'interpreted results.'
            );
          }
          case 'no-original-snapshot': {
            return 'The record does not contain the original snapshot of the results.';
          }
          case 'parse-error': {
            return 'The record could not be parsed.';
          }
          case 'precinct-not-found': {
            return 'The record references a precinct that does not exist.';
          }

          default: {
            throwIllegalValue(err, 'subType');
          }
        }
      })();
      return [msgBase, msgDetail].join(' ');
    }

    case 'metadata-file-not-found': {
      return 'Unable to find metadata file.';
    }

    case 'metadata-file-parse-error': {
      return 'Unable to parse metadata file.';
    }

    case 'usb-drive-path-error': {
      return 'The selected export is no longer available on the USB drive.';
    }

    default: {
      throwIllegalValue(err, 'type');
    }
  }
}
