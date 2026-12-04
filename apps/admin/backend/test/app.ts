import { expect, type Mocked, vi } from 'vitest';
import {
  buildMockDippedSmartCardAuth,
  type DippedSmartCardAuthApi,
} from '@votingworks/auth';
import {
  mockElectionManagerUser,
  mockSessionExpiresAt,
  mockSystemAdministratorUser,
} from '@votingworks/test-utils';
import {
  DEFAULT_SYSTEM_SETTINGS,
  type DippedSmartCardAuth,
  type Election,
  constructElectionKey,
  type ElectionDefinition,
  type ElectionDefinitionWithData,
  type ElectionRegisteredVoterCounts,
  type SystemSettings,
  type BallotCandidateOrderings,
  type BallotPositions,
} from '@votingworks/types';
import * as grout from '@votingworks/grout';
import { assertDefined } from '@votingworks/basics';
import { pdfToText } from '@votingworks/backend';
import { CERTIFICATION_SIGNATURES_LABEL } from '@votingworks/ui';
import type { Buffer } from 'node:buffer';
import {
  generateElectionBasedSubfolderName,
  SCANNER_RESULTS_FOLDER,
} from '@votingworks/utils';
import {
  detectMultiUsbDrive,
  type MultiUsbDrive,
  SimulatedUsbPlatform,
  UsbDiskDevPathSchema,
  type UsbDriveFilesystemType,
  type UsbDriveStatus,
} from '@votingworks/usb-drive';
import {
  createMockPrinterHandler,
  type MemoryPrinterHandler,
} from '@votingworks/printing';
import {
  LogSource,
  mockBaseLogger,
  type MockBaseLogger,
  type MockLogger,
  mockLogger,
} from '@votingworks/logging';
import {
  makeTemporaryDirectory,
  makeTemporaryFile,
} from '@votingworks/fixtures';
import type { Application } from 'express';
import type { Server } from 'node:http';
import {
  createElectionPackageZipArchive,
  type PartialElectionPackage,
} from '@votingworks/backend/test-utils';
import { listenForTest } from '@votingworks/grout-test-utils';
import type {
  Api,
  ElectionDefinitionApi,
  MachineMode,
  PeerApi,
} from '../src/index.ts';
import type { BaseStore } from '../src/types.ts';
import { Store } from '../src/store.ts';
import type { MachineModeController } from '../src/machine_mode.ts';
import { createWorkspace, type Workspace } from '../src/util/workspace.ts';
import { buildApp } from '../src/app.ts';
import { buildPeerApp } from '../src/peer_app.ts';
import { getMachineConfig } from '../src/machine_config.ts';
import { getUserRole } from '../src/util/auth.ts';

type ActualDirectory = string;
type MockFileTree = MockFile | MockDirectory | ActualDirectory;
type MockFile = Buffer;
interface MockDirectory {
  [name: string]: MockFileTree;
}

export function mockCastVoteRecordFileTree(
  electionDefinition: ElectionDefinition,
  mockDirectory: MockDirectory
): MockFileTree {
  const { election, ballotHash } = electionDefinition;
  return {
    [generateElectionBasedSubfolderName(election, ballotHash)]: {
      [SCANNER_RESULTS_FOLDER]: mockDirectory,
    },
  };
}

export function mockAuthStatus(
  auth: DippedSmartCardAuthApi,
  authStatus: DippedSmartCardAuth.AuthStatus
): void {
  const mockGetAuthStatus = vi.mocked(auth.getAuthStatus);
  mockGetAuthStatus.mockResolvedValue(authStatus);
}

export function mockMachineLocked(auth: DippedSmartCardAuthApi): void {
  mockAuthStatus(auth, {
    status: 'logged_out',
    reason: 'machine_locked',
  });
}

export function mockSystemAdministratorAuth(
  auth: DippedSmartCardAuthApi
): void {
  mockAuthStatus(auth, {
    status: 'logged_in',
    user: mockSystemAdministratorUser(),
    sessionExpiresAt: mockSessionExpiresAt(),
    programmableCard: { status: 'no_card' },
  });
}

export function mockElectionManagerAuth(
  auth: DippedSmartCardAuthApi,
  election: Election
): void {
  mockAuthStatus(auth, {
    status: 'logged_in',
    user: mockElectionManagerUser({
      electionKey: constructElectionKey(election),
    }),
    sessionExpiresAt: mockSessionExpiresAt(),
  });
}

export function saveTmpFile(
  contents: string | Buffer,
  extension?: string
): string {
  return makeTemporaryFile({ content: contents, postfix: extension });
}

// For now, returns electionId for client calls that still need it
export async function configureMachine(
  apiClient: grout.Client<Api>,
  auth: DippedSmartCardAuthApi,
  electionDefinition: ElectionDefinitionWithData,
  opts: {
    ballotPositions?: BallotPositions[];
    candidateOrderings?: BallotCandidateOrderings[];
    registeredVoterCounts?: ElectionRegisteredVoterCounts;
    systemSettings?: SystemSettings;
  } = {}
): Promise<string> {
  mockSystemAdministratorAuth(auth);

  const electionPackage = await createElectionPackageZipArchive({
    ballotPositions: opts.ballotPositions,
    candidateOrderings: opts.candidateOrderings,
    electionDefinition,
    registeredVoterCounts: opts.registeredVoterCounts,
    systemSettings: opts.systemSettings || DEFAULT_SYSTEM_SETTINGS,
  });

  const electionFilePath = saveTmpFile(electionPackage);
  const res = (await apiClient.configure({ electionFilePath })).unsafeUnwrap();

  return res.electionId;
}

export async function countCertificationSignaturesInLastPrint(
  mockPrinterHandler: MemoryPrinterHandler
): Promise<number> {
  const pdfText = await pdfToText(
    assertDefined(mockPrinterHandler.getLastPrintPath())
  );
  return pdfText.split(CERTIFICATION_SIGNATURES_LABEL).length - 1;
}

export function buildMockLogger(
  auth: DippedSmartCardAuthApi,
  store: BaseStore
): MockLogger {
  return mockLogger({
    source: LogSource.VxAdminService,
    getCurrentRole: () => getUserRole(auth, store),
    fn: vi.fn,
  });
}

export const devsdb = UsbDiskDevPathSchema.parse('/dev/sdb');

/**
 * Creates a mock USB drive (exFAT by default, `ext4` for backup drives),
 * attaches it, and waits until the app has detected and auto-mounted it.
 * Detection and mounting happen asynchronously (via a file watcher on the
 * {@link SimulatedUsbPlatform} state), so callers must await this before
 * exercising APIs that write to or read from the drive.
 */
export async function attachUsbDrive(
  apiClient: { getUsbDriveStatus: () => Promise<UsbDriveStatus> },
  usbPlatform: SimulatedUsbPlatform,
  contents?: MockFileTree,
  fstype: UsbDriveFilesystemType = 'exfat'
): Promise<void> {
  usbPlatform.createDrive({ diskPath: devsdb, fstype, contents });
  usbPlatform.insertDrive(devsdb);
  await vi.waitFor(
    async () => {
      expect((await apiClient.getUsbDriveStatus()).status).toEqual('mounted');
    },
    { timeout: 5_000 }
  );
}

export function buildMemoryMachineModeController(): MachineModeController {
  let mode: MachineMode = 'host';
  return {
    get: () => mode,
    set: (newMode) => {
      mode = newMode;
    },
  };
}

export interface TestEnvironment {
  logger: MockLogger;
  auth: Mocked<DippedSmartCardAuthApi>;
  workspace: Workspace;
  app: Application;
  apiClient: grout.Client<Api>;
  electionDefinitionApiClient: grout.Client<ElectionDefinitionApi>;
  peerApiClient: grout.Client<PeerApi>;
  peerLogger: MockBaseLogger;
  peerServer: Server;
  usbPlatform: SimulatedUsbPlatform;
  multiUsbDrive: MultiUsbDrive;
  mockPrinterHandler: MemoryPrinterHandler;
  machineMode: MachineModeController;
}

export function buildTestEnvironment({
  fileStore = false,
  workspaceRoot = makeTemporaryDirectory(),
}: {
  /** Backs the store with a database file, e.g. for backups that copy it. */
  fileStore?: boolean;
  /** Uses an existing workspace, e.g. one a backup was restored into. */
  workspaceRoot?: string;
} = {}): TestEnvironment {
  const auth = buildMockDippedSmartCardAuth(vi.fn);
  const workspace = createWorkspace(
    workspaceRoot,
    mockBaseLogger({ fn: vi.fn }),
    fileStore ? {} : { store: Store.memoryStore(workspaceRoot) }
  );
  const logger = buildMockLogger(auth, workspace.store);
  const usbPlatform = new SimulatedUsbPlatform(makeTemporaryDirectory());
  const multiUsbDrive = detectMultiUsbDrive({ logger, platform: usbPlatform });
  const mockPrinterHandler = createMockPrinterHandler();
  const machineMode = buildMemoryMachineModeController();
  const app = buildApp({
    auth,
    workspace,
    logger,
    multiUsbDrive,
    printer: mockPrinterHandler.printer,
    machineMode,
  });
  const { port } = listenForTest(app);
  const baseUrl = `http://localhost:${port}/api`;
  const apiClient = grout.createClient<Api>({
    baseUrl,
  });
  const electionDefinitionApiClient = grout.createClient<ElectionDefinitionApi>(
    { baseUrl: `${baseUrl}/election-definition` }
  );

  const peerLogger = mockBaseLogger({ fn: vi.fn });
  const peerApp = buildPeerApp({
    workspace,
    logger: peerLogger,
    machineId: getMachineConfig().machineId,
  });
  const { server: peerServer, port: peerPort } = listenForTest(peerApp);
  const peerApiClient = grout.createClient<PeerApi>({
    baseUrl: `http://localhost:${peerPort}/api`,
  });

  mockMachineLocked(auth);

  return {
    logger,
    auth,
    workspace,
    app,
    apiClient,
    electionDefinitionApiClient,
    peerApiClient,
    peerLogger,
    peerServer,
    usbPlatform,
    multiUsbDrive,
    mockPrinterHandler,
    machineMode,
  };
}

/**
 * @returns The path to the newly created temporary file.
 */
export async function writeTempElectionZip(
  pkg: PartialElectionPackage
): Promise<string> {
  return makeTemporaryFile({
    content: await createElectionPackageZipArchive(pkg),
  });
}
