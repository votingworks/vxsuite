import type { Result } from '@votingworks/basics';
import type {
  EncodedImage,
  HmpbBallotPaperSize,
  SheetOf,
} from '@votingworks/types';

export interface BatchScanner {
  isAttached(): boolean;
  isImprinterDetected(): Promise<boolean>;
  /** Whether the scanner can send double-fed sheets to a separate tray and keep scanning. */
  canEjectDoubleFeeds(): boolean;
  startBatch(options?: ScanOptions): BatchControl;
}

export interface ScanOptions {
  /** Directory to write scanned images into; defaults to a new temporary directory. */
  directory?: string;
  /** Expected paper size; defaults to letter. */
  pageSize?: HmpbBallotPaperSize;
  /** Prefix for the audit ID to imprint on the ballot, an undefined value means no imprinting. */
  imprintIdPrefix?: string;
  /** Send double-fed sheets to a separate tray and keep scanning, for scanners that can. */
  ejectDoubleFeeds?: boolean;
  /** Called for each double-fed sheet sent to the separate tray. */
  onDoubleFeedEjected?: () => void;
  /** Called if the operator pauses the batch on the scanner itself, for scanners that report it. */
  onPausedOnScanner?: () => void;
}

export interface BatchControl {
  /** Resolves to the next sheet, `undefined` once the tray is empty, or an error the scanner reported. */
  scanSheet(): Promise<Result<ScannedSheetInfo | undefined, BatchScannerError>>;
  /**
   * Stops feeding sheets but lets `scanSheet` return every sheet the scanner fed, or resolves to an
   * error if the scanner won't stop. Only scanners that feed ahead of `scanSheet` implement it;
   * later calls share the first call's result.
   */
  finishFeeding?(): Promise<Result<StoppedFeed, BatchScannerError>>;
  /** Stops the batch and resolves once the scanner has stopped; also called after `scanSheet` fails. */
  endBatch(): Promise<void>;
}

export interface StoppedFeed {
  /** Whether the scanner stopped on a double-fed sheet, which the batch doesn't count. */
  readonly doubleFed: boolean;
}

export type BatchScannerErrorCode =
  | 'jammed'
  | 'double_feed'
  | 'cover_open'
  | 'staple_detected'
  | 'stopped_on_scanner'
  | 'error_active'
  /** The scanner went off USB before the batch fed a sheet. */
  | 'disconnected'
  | 'scan_failed';

export interface BatchScannerError {
  readonly code: BatchScannerErrorCode;
  readonly message: string;
}

/** A sheet the scanner wrote to files. */
export interface ScannedSheetFiles {
  frontPath: string;
  backPath: string;
  ballotAuditId?: string;
}

/** A sheet the scanner delivered in memory, front then back. */
export interface ScannedSheetImages {
  images: SheetOf<EncodedImage>;
  ballotAuditId?: string;
}

export type ScannedSheetInfo = ScannedSheetFiles | ScannedSheetImages;
