import { z } from 'zod';

const U16 = z.int().min(0).max(0xffff);

const ErrorCodeSchema = z.enum([
  'disconnected',
  'alreadyConnected',
  'scanInProgress',
  'scanFailed',
  'doubleFeedDetected',
  'other',
]);

/** Validates `pdictl`'s `Status`. */
export const StatusSchema = z.object({
  rearLeftSensorCovered: z.boolean(),
  rearRightSensorCovered: z.boolean(),
  branderPositionSensorCovered: z.boolean(),
  hiSpeedMode: z.boolean(),
  coverOpen: z.boolean(),
  scannerEnabled: z.boolean(),
  frontLeftSensorCovered: z.boolean(),
  frontM1SensorCovered: z.boolean(),
  frontM2SensorCovered: z.boolean(),
  frontM3SensorCovered: z.boolean(),
  frontM4SensorCovered: z.boolean(),
  frontM5SensorCovered: z.boolean(),
  frontRightSensorCovered: z.boolean(),
  scannerReady: z.boolean(),
  xmtAborted: z.boolean(),
  documentJam: z.boolean(),
  scanArrayPixelError: z.boolean(),
  inDiagnosticMode: z.boolean(),
  documentInScanner: z.boolean(),
  calibrationOfUnitNeeded: z.boolean(),
});

/** Validates `pdictl`'s `DoubleFeedDetectionCalibrationConfig`. */
export const DoubleFeedDetectionCalibrationConfigSchema = z.object({
  ledIntensity: U16,
  singleSheetCalibrationValue: U16,
  doubleSheetCalibrationValue: U16,
  thresholdValue: U16,
});

/** Validates `pdictl`'s `Response`. */
export const ResponseSchema = z.discriminatedUnion('response', [
  z.object({ response: z.literal('ok') }),
  z.object({
    response: z.literal('error'),
    code: ErrorCodeSchema,
    message: z.string().nullable(),
  }),
  z.object({ response: z.literal('scannerStatus'), status: StatusSchema }),
  z.object({
    response: z.literal('doubleFeedDetectionCalibrationConfig'),
    config: DoubleFeedDetectionCalibrationConfigSchema,
  }),
]);

/** Validates `pdictl`'s `Event`. */
export const EventSchema = z.discriminatedUnion('event', [
  z.object({
    event: z.literal('error'),
    code: ErrorCodeSchema,
    message: z.string().nullable(),
  }),
  z.object({ event: z.literal('scanStart') }),
  z.object({ event: z.literal('coverOpen') }),
  z.object({ event: z.literal('coverClosed') }),
  z.object({ event: z.literal('ejectPaused') }),
  z.object({ event: z.literal('ejectResumed') }),
  z.object({ event: z.literal('doubleFeedCalibrationComplete') }),
  z.object({ event: z.literal('doubleFeedCalibrationTimedOut') }),
  z.object({ event: z.literal('imageSensorCalibrationComplete') }),
  z.object({
    event: z.literal('imageSensorCalibrationFailed'),
    error: z.string(),
  }),
]);

/** Validates a JSON message from `pdictl`. */
export const MessageSchema = z.union([EventSchema, ResponseSchema]);
