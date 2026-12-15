import { Buffer } from 'node:buffer';
import { afterEach, beforeEach, describe, expect, test, vi } from 'vitest';

import {
  runUiStringApiTests,
  runUiStringMachineConfigurationTests,
  runUiStringMachineDeconfigurationTests,
} from '@votingworks/backend/test-utils';
import { buildMockInsertedSmartCardAuth } from '@votingworks/auth';
import { makeTemporaryDirectory } from '@votingworks/fixtures';
import {
  constructElectionKey,
  testCdfBallotDefinition,
} from '@votingworks/types';
import {
  BooleanEnvironmentVariableName,
  getFeatureFlagMock,
} from '@votingworks/utils';

import {
  mockElectionManagerUser,
  mockSessionExpiresAt,
  parseElectionDefinition,
} from '@votingworks/test-utils';
import {
  type MockUsbDrive,
  createMockUsbDrive,
} from '@votingworks/usb-drive/mocks';
import { createMockPrinterHandler } from '@votingworks/printing';
import { mockBaseLogger } from '@votingworks/logging';
import { MockBarcodeClient } from '@votingworks/barcode-reader';
import { Store } from './store.ts';
import { createWorkspace, type Workspace } from './util/workspace.ts';
import { type Api, buildApi } from './app.ts';
import { buildMockLogger } from '../test/app_helpers.ts';

const mockFeatureFlagger = getFeatureFlagMock();

vi.mock(import('@votingworks/utils'), async (importActual) => ({
  ...(await importActual()),
  isFeatureFlagEnabled: (flag) => mockFeatureFlagger.isEnabled(flag),
}));

const store = Store.memoryStore();
let workspace: Workspace;

beforeEach(() => {
  workspace = createWorkspace(
    makeTemporaryDirectory(),
    mockBaseLogger({ fn: vi.fn }),
    {
      store,
    }
  );
});

const mockAuth = buildMockInsertedSmartCardAuth(vi.fn);
const electionDefinition = parseElectionDefinition(
  Buffer.from(JSON.stringify(testCdfBallotDefinition))
);

afterEach(() => {
  workspace.unconfigure();
});

runUiStringApiTests({
  api: () =>
    buildApi({
      auth: mockAuth,
      usbDrive: createMockUsbDrive().usbDrive,
      printer: createMockPrinterHandler().printer,
      logger: buildMockLogger(mockAuth, workspace),
      barcodeClient: new MockBarcodeClient(),
      workspace,
    }).methods(),
  store: store.getUiStringsStore(),
  beforeEach,
  afterEach,
  expect,
  test,
  resetAllMocks: vi.resetAllMocks,
});

describe('configureElectionPackageFromUsb', () => {
  let mockUsbDrive: MockUsbDrive;
  let api: Api;

  beforeEach(() => {
    mockFeatureFlagger.resetFeatureFlags();
    mockFeatureFlagger.enableFeatureFlag(
      BooleanEnvironmentVariableName.SKIP_ELECTION_PACKAGE_AUTHENTICATION
    );

    mockUsbDrive = createMockUsbDrive();
    api = buildApi({
      auth: mockAuth,
      usbDrive: mockUsbDrive.usbDrive,
      printer: createMockPrinterHandler().printer,
      logger: buildMockLogger(mockAuth, workspace),
      barcodeClient: new MockBarcodeClient(),
      workspace,
    });

    mockAuth.getAuthStatus.mockImplementation(() =>
      Promise.resolve({
        status: 'logged_in',
        user: mockElectionManagerUser({
          electionKey: constructElectionKey(electionDefinition.election),
        }),
        sessionExpiresAt: mockSessionExpiresAt(),
      })
    );
  });

  runUiStringMachineConfigurationTests({
    electionDefinition,
    getMockUsbDrive: () => mockUsbDrive,
    runConfigureMachine: () => api.methods().configureElectionPackageFromUsb(),
    store: store.getUiStringsStore(),
    expect,
    test,
  });
});

describe('unconfigureMachine', () => {
  runUiStringMachineDeconfigurationTests({
    runUnconfigureMachine: () =>
      buildApi({
        auth: mockAuth,
        usbDrive: createMockUsbDrive().usbDrive,
        printer: createMockPrinterHandler().printer,
        logger: buildMockLogger(mockAuth, workspace),
        barcodeClient: new MockBarcodeClient(),
        workspace,
      })
        .methods()
        .unconfigureMachine(),
    store: store.getUiStringsStore(),
    expect,
    test,
  });
});
