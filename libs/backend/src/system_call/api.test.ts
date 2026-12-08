/* eslint-disable prefer-regex-literals */

import {
  beforeEach,
  expect,
  onTestFinished,
  test,
  vi,
  afterEach,
} from 'vitest';
import {
  type MockUsbDrive,
  createMockUsbDrive,
} from '@votingworks/usb-drive/mocks';
import { LogEventId, type MockLogger, mockLogger } from '@votingworks/logging';
import type { DiskSpaceSummary } from '@votingworks/utils';
import { type SystemCallApiMethods, createSystemCallApi } from './api.ts';
import type { GetAuthStatus } from './auth.ts';
import { execFile } from '../exec.ts';
import { type AudioInfo, getAudioInfo } from './get_audio_info.ts';
import { type BatteryInfo, getBatteryInfo } from './get_battery_info.ts';
import type { LogsExportError } from './export_logs_to_usb.ts';
import {
  type PathDiskSpaceSummary,
  getDiskSpaceSummaries,
} from './disk_space_summaries.ts';

vi.mock(import('node:fs/promises'), async (importActual) => ({
  ...(await importActual()),
  stat: vi.fn().mockRejectedValue(new Error('not mocked yet')),
}));

vi.mock(
  import('../exec.ts'),
  async (importActual): Promise<typeof import('../exec.ts')> => ({
    ...(await importActual()),
    execFile: vi.fn(),
  })
);

vi.mock(import('./get_audio_info.ts'));
vi.mock(import('./get_battery_info.ts'));
vi.mock(import('./disk_space_summaries.ts'));

const actualTimezone = process.env['TZ'];

const vendorUser = { role: 'vendor', jurisdiction: '*' } as const;
const systemAdministratorUser = {
  role: 'system_administrator',
  jurisdiction: 'vx.test',
  programmingMachineType: 'admin',
} as const;

let mockUsbDrive: MockUsbDrive;
let logger: MockLogger;
let mockGetAuthStatus: ReturnType<typeof vi.fn<GetAuthStatus>>;
let api: SystemCallApiMethods;

beforeEach(() => {
  vi.clearAllMocks();
  (process.env.VX_CONFIG_ROOT as string) = '/vx/config';
  mockUsbDrive = createMockUsbDrive();
  logger = mockLogger({ fn: vi.fn });
  mockGetAuthStatus = vi.fn<GetAuthStatus>(() =>
    Promise.resolve({
      status: 'logged_in',
      user: vendorUser,
      sessionExpiresAt: new Date(),
    })
  );
  api = createSystemCallApi({
    usbDrive: mockUsbDrive.usbDrive,
    logger,
    machineId: 'TEST-MACHINE-ID',
    codeVersion: 'TEST-CODE-VERSION',
    workspacePath: 'TEST-WORKSPACE-PATH',
    getAuthStatus: mockGetAuthStatus,
  });
});

// setClock changes the process's TZ variable so it must be reset
afterEach(() => {
  process.env = {
    ...process.env,
    TZ: actualTimezone,
  };
  vi.unstubAllEnvs();
});

test('exportLogsToUsb', async () => {
  expect(
    (await api.exportLogsToUsb({ format: 'vxf' })).err()
  ).toEqual<LogsExportError>({ code: 'no-logs-directory' });
});

test('rebootToVendorMenu', async () => {
  await api.rebootToVendorMenu();
  expect(logger.logAsCurrentRole).toHaveBeenCalledWith(
    LogEventId.RebootMachine,
    {
      message: 'Vendor rebooted the machine into the vendor menu.',
    }
  );
  expect(execFile).toHaveBeenCalledWith('sudo', [
    expect.stringMatching(
      new RegExp(
        '^/.*/libs/backend/intermediate-scripts/reboot-to-vendor-menu$'
      )
    ),
    '/vx/config/app-flags',
  ]);
});

test('rebootToVendorMenu requires vendor auth', async () => {
  mockGetAuthStatus.mockResolvedValue({
    status: 'logged_out',
    reason: 'no_card',
  });
  await expect(api.rebootToVendorMenu()).rejects.toThrow();
  expect(logger.logAsCurrentRole).not.toHaveBeenCalled();
  expect(execFile).not.toHaveBeenCalled();

  mockGetAuthStatus.mockResolvedValue({
    status: 'logged_in',
    user: systemAdministratorUser,
    sessionExpiresAt: new Date(),
  });
  await expect(api.rebootToVendorMenu()).rejects.toThrow();
  expect(logger.logAsCurrentRole).not.toHaveBeenCalled();
  expect(execFile).not.toHaveBeenCalled();
});

test('rebootToVendorMenu in dev', async () => {
  delete (process.env as unknown as { VX_CONFIG_ROOT: undefined })
    .VX_CONFIG_ROOT;

  await api.rebootToVendorMenu();
  expect(logger.logAsCurrentRole).toHaveBeenCalledWith(
    LogEventId.RebootMachine,
    {
      message: 'Vendor rebooted the machine into the vendor menu.',
    }
  );
  expect(execFile).toHaveBeenCalledWith('sudo', [
    expect.stringMatching(
      new RegExp(
        '^/.*/libs/backend/intermediate-scripts/reboot-to-vendor-menu$'
      )
    ),
    '/tmp',
  ]);
});

test('powerDown', async () => {
  await api.powerDown();
  expect(logger.logAsCurrentRole).toHaveBeenCalledWith(LogEventId.PowerDown, {
    message: 'User powered down the machine.',
  });
  expect(execFile).toHaveBeenCalledWith('sudo', [
    expect.stringMatching(
      new RegExp('^/.*/libs/backend/intermediate-scripts/power-down$')
    ),
  ]);
});

test('reboot runs the script via sudo in production', async () => {
  vi.stubEnv('NODE_ENV', 'production');
  await api.reboot();
  expect(logger.logAsCurrentRole).toHaveBeenCalledWith(
    LogEventId.RebootMachine,
    {
      message: 'User rebooted the machine.',
    }
  );
  expect(execFile).toHaveBeenCalledWith('sudo', [
    expect.stringMatching(
      new RegExp('^/.*/libs/backend/intermediate-scripts/reboot$')
    ),
  ]);
});

test('reboot exits the process in development', async () => {
  vi.stubEnv('NODE_ENV', 'development');
  const exit = vi.spyOn(process, 'exit').mockImplementation(() => {
    throw new Error('process.exit');
  });
  onTestFinished(() => exit.mockRestore());

  await expect(api.reboot()).rejects.toThrow('process.exit');
  expect(logger.logAsCurrentRole).toHaveBeenCalledWith(
    LogEventId.RebootMachine,
    {
      message: 'User rebooted the machine.',
    }
  );
  expect(exit).toHaveBeenCalledWith(0);
  expect(execFile).not.toHaveBeenCalled();
});

test('setClock', async () => {
  await api.setClock({
    isoDatetime: '2020-11-03T15:00Z',
    ianaZone: 'America/Chicago',
  });

  expect(execFile).toHaveBeenNthCalledWith(1, 'sudo', [
    expect.stringMatching(
      new RegExp('^/.*/libs/backend/intermediate-scripts/set-clock$')
    ),
    'America/Chicago',
    '2020-11-03 09:00:00',
  ]);
  expect(logger.logAsCurrentRole).toHaveBeenLastCalledWith(
    LogEventId.SystemClockChangeComplete,
    expect.objectContaining({
      disposition: 'success',
      newDatetime: '2020-11-03T15:00Z',
      newTimezone: 'America/Chicago',
    })
  );
});

test('getAudioInfo', async () => {
  const audioInfo: AudioInfo = {
    builtin: {
      headphonesActive: false,
      name: 'alsa_output.pci.analog-stereo',
    },
    usb: {
      name: 'alsa_output.usb.stereo',
    },
  };
  vi.mocked(getAudioInfo).mockResolvedValue(audioInfo);
  await expect(api.getAudioInfo()).resolves.toEqual(audioInfo);
});

test('getBatteryInfo', async () => {
  const batteryInfo: BatteryInfo = {
    level: 0.75,
    discharging: false,
  };
  vi.mocked(getBatteryInfo).mockResolvedValue(batteryInfo);
  await expect(api.getBatteryInfo()).resolves.toEqual(batteryInfo);
  expect(getBatteryInfo).toHaveBeenCalledWith({ logger });
});

test('getDiskSpaceSummary logs when disk space is low', async () => {
  const workspaceSummary: PathDiskSpaceSummary = {
    path: 'TEST-WORKSPACE-PATH',
    mountpoint: '/',
    total: 1000,
    used: 990,
    available: 10,
  };
  vi.mocked(getDiskSpaceSummaries).mockResolvedValue([workspaceSummary]);
  expect(await api.getDiskSpaceSummary()).toEqual<DiskSpaceSummary>({
    total: 1000,
    used: 990,
    available: 10,
  });
  expect(getDiskSpaceSummaries).toHaveBeenCalledWith(['TEST-WORKSPACE-PATH']);
  expect(logger.logAsCurrentRole).toHaveBeenCalledWith(
    LogEventId.LowDiskSpace,
    expect.objectContaining({
      message: 'Free disk space is down to 1% (10.0 KB of 1000.0 KB).',
    })
  );
});

test('getDiskSpaceSummary does not log when disk space is sufficient', async () => {
  const workspaceSummary: PathDiskSpaceSummary = {
    path: 'TEST-WORKSPACE-PATH',
    mountpoint: '/',
    total: 1000,
    used: 500,
    available: 500,
  };
  vi.mocked(getDiskSpaceSummaries).mockResolvedValue([workspaceSummary]);
  expect(await api.getDiskSpaceSummary()).toEqual<DiskSpaceSummary>({
    total: 1000,
    used: 500,
    available: 500,
  });
  expect(getDiskSpaceSummaries).toHaveBeenCalledWith(['TEST-WORKSPACE-PATH']);
  expect(logger.logAsCurrentRole).not.toHaveBeenCalled();
});
