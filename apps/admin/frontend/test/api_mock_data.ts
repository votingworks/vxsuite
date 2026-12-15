import { DateWithoutTime, ok } from '@votingworks/basics';
import type {
  BackupDetails,
  BackupStatus,
  CastVoteRecordFileMetadata,
  CastVoteRecordFileRecord,
  CvrFileImportInfo,
  ManualResultsMetadata,
} from '@votingworks/admin-backend';

export const mockCastVoteRecordFileRecord: CastVoteRecordFileRecord = {
  id: '',
  electionId: '',
  filename: '',
  exportTimestamp: '',
  numCvrsImported: 0,
  numCvrsNotInEarlierImports: 0,
  numCvrsOnlyInThisImport: 0,
  pollingPlaceIds: [],
  precinctIds: [],
  scannerIds: [],
  sha256Hash: '',
  createdAt: '',
  source: 'usb',
};

export const TEST_FILE1 =
  'TEST__machine_0001__10_ballots__2020-12-09_15-49-32.jsonl';
export const TEST_FILE2 =
  'TEST__machine_0003__5_ballots__2020-12-07_15-49-32.jsonl';
export const LIVE_FILE1 = 'machine_0002__10_ballots__2020-12-09_15-59-32.jsonl';

export const mockCastVoteRecordImportInfo: CvrFileImportInfo = {
  wasExistingFile: false,
  newlyAdded: 1000,
  alreadyPresent: 0,
  exportedTimestamp: new Date().toISOString(),
  fileMode: 'test',
  fileName: 'cvrs.jsonl',
  id: 'cvr-file-1',
};

export const mockCastVoteRecordFileMetadata: CastVoteRecordFileMetadata[] = [
  {
    name: LIVE_FILE1,
    path: `/tmp/${LIVE_FILE1}`,
    cvrCount: 10,
    scannerIds: ['0002'],
    exportTimestamp: new Date(2020, 11, 9, 15, 59, 32),
    isTestModeResults: false,
    pollingPlaceIds: ['polling-place-1'],
  },
  {
    name: TEST_FILE1,
    path: `/tmp/${TEST_FILE1}`,
    cvrCount: 10,
    scannerIds: ['0001'],
    exportTimestamp: new Date(2020, 11, 9, 15, 49, 32),
    isTestModeResults: true,
    pollingPlaceIds: ['polling-place-2'],
  },
  {
    name: TEST_FILE2,
    path: `/tmp/${TEST_FILE2}`,
    cvrCount: 5,
    scannerIds: ['0003'],
    exportTimestamp: new Date(2020, 11, 7, 15, 49, 32),
    isTestModeResults: true,
    pollingPlaceIds: ['polling-place-3'],
  },
];

export const mockManualResultsMetadata: ManualResultsMetadata[] = [
  {
    ballotStyleGroupId: '1-Ma',
    precinctId: 'precinct-c1-w1-1',
    votingMethod: 'precinct',
    ballotCount: 10,
    createdAt: new Date().toISOString(),
    contestCount: 5,
    enteredContestCount: 5,
    invalidContestCount: 0,
  },
];

export const mockBackupDetails: BackupDetails = {
  machineId: '0000',
  createdAt: '2026-10-08T12:00:00.000Z',
  election: {
    id: 'election-general',
    title: 'General Election',
    date: new DateWithoutTime('2020-11-03'),
    jurisdictionName: 'Franklin County',
    state: 'State of Hamilton',
  },
  cvrCount: 0,
};

export const mockSavedBackupStatus: BackupStatus = {
  status: 'ended',
  result: ok({
    path: '/media/vx/backup/vxadmin-backups/example-county_general-election_abc123',
    details: mockBackupDetails,
  }),
};
