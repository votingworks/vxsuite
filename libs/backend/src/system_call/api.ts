import type { UsbDrive } from '@votingworks/usb-drive';
import {
  type LogExportFormat,
  type Logger,
  LogEventId,
} from '@votingworks/logging';
import {
  getLowDiskSpaceWarningMessage,
  type DiskSpaceSummary,
} from '@votingworks/utils';

import type { GetAuthStatus } from './auth.ts';
import { exportLogsToUsb } from './export_logs_to_usb.ts';
import { reboot } from './reboot.ts';
import { rebootToVendorMenu } from './reboot_to_vendor_menu.ts';
import { powerDown } from './power_down.ts';
import { type SetClockParams, setClock } from './set_clock.ts';
import { getBatteryInfo } from './get_battery_info.ts';
import { getAudioInfo } from './get_audio_info.ts';
import { getDiskSpaceSummaries } from './disk_space_summaries.ts';
import {
  getUsbPortStatus,
  toggleUsbPorts,
  type UsbPortAction,
} from './usb_port_status.ts';
import { getNodeEnv } from '../globals.ts';

// Work around "The inferred type of 'createReactQueryApi' cannot be named …"
// errors in `libs/ui/src/system_call_api.tsx`.
export type { AudioInfo } from './get_audio_info.ts';
export type { SetClockParams, setClock } from './set_clock.ts';
export type { UsbPortAction, UsbPortStatus } from './usb_port_status.ts';

function buildApi({
  usbDrive,
  logger,
  machineId,
  codeVersion,
  workspacePath,
  getAuthStatus,
}: {
  usbDrive: UsbDrive;
  logger: Logger;
  machineId: string;
  codeVersion: string;
  workspacePath: string;
  getAuthStatus: GetAuthStatus;
}) {
  return {
    exportLogsToUsb: async (input: { format: LogExportFormat }) =>
      exportLogsToUsb({
        usbDrive,
        logger,
        format: input.format,
        machineId,
        codeVersion,
      }),
    reboot: async () => reboot(logger),
    rebootToVendorMenu: async () =>
      rebootToVendorMenu({ getAuthStatus, logger }),
    powerDown: async () => powerDown(logger),
    setClock: async (input: SetClockParams) => setClock({ ...input, logger }),
    getBatteryInfo: async () => getBatteryInfo({ logger }),
    getAudioInfo: async () => getAudioInfo({ logger, nodeEnv: getNodeEnv() }),
    getUsbPortStatus: async () =>
      // @coverage-defer
      getUsbPortStatus({ logger, nodeEnv: getNodeEnv() }),
    toggleUsbPorts: async (input: { action: UsbPortAction }) =>
      // @coverage-defer
      toggleUsbPorts({ action: input.action, logger, nodeEnv: getNodeEnv() }),
    getDiskSpaceSummary: async () => {
      const [{ total, used, available }] = await getDiskSpaceSummaries([
        workspacePath,
      ]);
      const diskSpaceSummary: DiskSpaceSummary = { total, used, available };
      const warningMessage = getLowDiskSpaceWarningMessage(diskSpaceSummary);
      if (warningMessage) {
        void logger.logAsCurrentRole(LogEventId.LowDiskSpace, {
          message: warningMessage,
        });
      }
      return diskSpaceSummary;
    },
  };
}

/** Grout API methods for system call functions */
export type SystemCallApiMethods = ReturnType<typeof buildApi>;

/** Creates a shareable implementation of {@link SystemCallApiMethods}. */
export function createSystemCallApi({
  usbDrive,
  logger,
  machineId,
  codeVersion,
  workspacePath,
  getAuthStatus,
}: {
  usbDrive: UsbDrive;
  logger: Logger;
  machineId: string;
  codeVersion: string;
  workspacePath: string;
  getAuthStatus: GetAuthStatus;
}): SystemCallApiMethods {
  return buildApi({
    usbDrive,
    logger,
    machineId,
    codeVersion,
    workspacePath,
    getAuthStatus,
  });
}
