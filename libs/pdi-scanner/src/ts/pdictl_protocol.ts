// Generated from `rust/src/main.rs` by `cargo test`; do not edit.
// Run `UPDATE_TS_BINDINGS=1 cargo test ts_bindings` to regenerate.
/* eslint-disable */

export type Command = { "command": "exit" } | { "command": "connect" } | { "command": "disconnect" } | { "command": "getScannerStatus" } | { "command": "enableScanning", bitonalThreshold: ClampedPercentage, doubleFeedDetectionEnabled: boolean, paperLengthInches: number, } | { "command": "disableScanning" } | { "command": "ejectDocument", ejectMotion: EjectMotion, } | { "command": "calibrateDoubleFeedDetection", calibrationType: DoubleFeedDetectionCalibrationType, } | { "command": "getDoubleFeedDetectionCalibrationConfig" } | { "command": "calibrateImageSensors" } | { "command": "reboot" };

export type Message = Event | Response;

export type Response = { "response": "ok" } | { "response": "error", code: ErrorCode, message: string | null, } | { "response": "scannerStatus", status: Status, } | { "response": "doubleFeedDetectionCalibrationConfig", config: DoubleFeedDetectionCalibrationConfig, };

export type Event = { "event": "error", code: ErrorCode, message: string | null, } | { "event": "scanStart" } | { "event": "coverOpen" } | { "event": "coverClosed" } | { "event": "ejectPaused" } | { "event": "ejectResumed" } | { "event": "doubleFeedCalibrationComplete" } | { "event": "doubleFeedCalibrationTimedOut" } | { "event": "imageSensorCalibrationComplete" } | { "event": "imageSensorCalibrationFailed", 
/**
 * Always a fieldless calibration event, so it serializes as its name.
 */
error: string, };

export type ErrorCode = "disconnected" | "alreadyConnected" | "scanInProgress" | "scanFailed" | "doubleFeedDetected" | "other";

/**
 * The status of the scanner.
 *
 * Note: bit 7 of each byte is always set to 1.
 */
export type Status = { 
/**
 * Byte 0, Bit 0 (0x01)
 */
rearLeftSensorCovered: boolean, 
/**
 * Byte 0, Bit 1 (0x02) – omitted in `UltraScan`
 */
rearRightSensorCovered: boolean, 
/**
 * Byte 0, Bit 2 (0x04)
 */
branderPositionSensorCovered: boolean, 
/**
 * Byte 0, Bit 3 (0x08)
 */
hiSpeedMode: boolean, 
/**
 * Byte 0, Bit 4 (0x10)
 */
coverOpen: boolean, 
/**
 * Byte 0, Bit 5 (0x20) – not defined
 * `future_use`: bool,
 * Byte 0, Bit 6 (0x40)
 */
scannerEnabled: boolean, 
/**
 * Byte 1, Bit 0 (0x01)
 */
frontLeftSensorCovered: boolean, 
/**
 * Byte 1, Bit 1 (0x02) – omitted in `UltraScan`
 */
frontM1SensorCovered: boolean, 
/**
 * Byte 1, Bit 2 (0x04) – omitted in `UltraScan`
 */
frontM2SensorCovered: boolean, 
/**
 * Byte 1, Bit 3 (0x08) – omitted in `UltraScan`
 */
frontM3SensorCovered: boolean, 
/**
 * Byte 1, Bit 4 (0x10) – omitted in `UltraScan`
 */
frontM4SensorCovered: boolean, 
/**
 * Byte 1, Bit 5 (0x20) – omitted in Duplex and `UltraScan`
 */
frontM5SensorCovered: boolean, 
/**
 * Byte 1, Bit 6 (0x40) – omitted in Duplex and `UltraScan`
 */
frontRightSensorCovered: boolean, 
/**
 * Byte 2, Bit 0 (0x01)
 */
scannerReady: boolean, 
/**
 * Byte 2, Bit 1 (0x02) – com error
 */
xmtAborted: boolean, 
/**
 * Byte 2, Bit 2 (0x04)
 */
documentJam: boolean, 
/**
 * Byte 2, Bit 3 (0x08)
 */
scanArrayPixelError: boolean, 
/**
 * Byte 2, Bit 4 (0x10)
 */
inDiagnosticMode: boolean, 
/**
 * Byte 2, Bit 5 (0x20)
 */
documentInScanner: boolean, 
/**
 * Byte 2, Bit 6 (0x40)
 */
calibrationOfUnitNeeded: boolean, };

/**
 * Which direction to eject the document, and whether to hold it there.
 */
export type EjectMotion = "toRear" | "toFront" | "toFrontAndHold" | "toFrontAndRescan";

/**
 * Whether double feed calibration uses a single sheet of paper or two.
 */
export type DoubleFeedDetectionCalibrationType = "single" | "double";

/**
 * Internal configuration values set by the double feed detection calibration process.
 */
export type DoubleFeedDetectionCalibrationConfig = { ledIntensity: number, singleSheetCalibrationValue: number, doubleSheetCalibrationValue: number, thresholdValue: number, };

/**
 * A percentage value clamped to the range 0..=100.
 */
export type ClampedPercentage = number;
