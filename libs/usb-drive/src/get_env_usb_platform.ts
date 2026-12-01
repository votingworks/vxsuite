import {
  BooleanEnvironmentVariableName,
  isFeatureFlagEnabled,
} from '@votingworks/utils';
import { getMockUsbDirPath } from './mocks/mock_usb_dir.ts';
import { SimulatedUsbPlatform } from './mocks/simulated_usb_platform.ts';
import { RealUsbPlatform } from './usb_platform.ts';
import type { UsbPlatform } from './usb_platform_types.ts';

/**
 * Gets the appropriate USB platform based on the environment.
 */
export function getEnvUsbPlatform(): UsbPlatform {
  return isFeatureFlagEnabled(BooleanEnvironmentVariableName.USE_MOCK_USB_DRIVE)
    ? new SimulatedUsbPlatform(getMockUsbDirPath())
    : new RealUsbPlatform();
}
