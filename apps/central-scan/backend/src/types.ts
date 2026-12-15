import type { BallotPageLayout, BatchInfo, Id, Rect } from '@votingworks/types';
import type { BatchScannerErrorCode } from './batch_scanner.ts';

export interface MachineConfig {
  machineId: string;
  codeVersion: string;
}
export type BatchPauseReason =
  | { type: 'tray-empty' }
  | {
      type: 'review';
      uncountedSheetCount: number;
      isFromManualPause: boolean;
      doubleFed: boolean;
    }
  | { type: 'double-feed' }
  | { type: 'manual'; uncountedSheetCount: number };

export type BatchErrorReason =
  | { type: 'scanner'; code: Exclude<BatchScannerErrorCode, 'disconnected'> }
  | { type: 'internal' };

export type BatchScannerMachineStatus =
  | { state: 'idle' }
  | { state: 'scanning'; batchId: Id }
  | {
      state: 'needsReview';
      batchId: Id;
      sheetId: Id;
      /** How many sheets lie above this one in the output tray. */
      sheetsAboveCount: number;
      /** How many sheets await review, including this one. */
      reviewSheetCount: number;
      /** Whether the scanner is still returning sheets it fed, which may need review too. */
      isScanningRemainingSheets: boolean;
      uncountedSheetCount: number;
      isFromManualPause: boolean;
    }
  | {
      state: 'paused';
      batchId: Id;
      pauseReason: BatchPauseReason;
      /** Whether resuming failed because the scanner is showing an error. */
      isScannerErrorActive?: boolean;
    }
  | { state: 'error'; batchId: Id; errorReason: BatchErrorReason };

export type ScanStatus = BatchScannerMachineStatus & {
  isScannerAttached: boolean;
  batches: BatchInfo[];
  canUnconfigure: boolean;
  lifetimeSheetsCounted: number;
};

export interface DiscardedBatchesSummary {
  batchCount: number;
  sheetCount: number;
}

export interface BallotImage {
  imageUrl: string;
  ballotBounds: Rect;
  layout?: BallotPageLayout;
}

/**
 * Connection status of this scanner in a networked central-scan setup.
 * Mirrors VxAdmin's ClientConnectionStatus naming. A string union rather
 * than an enum so the frontend can use it via type-only imports.
 */
export type NetworkConnectionStatus =
  | 'offline'
  | 'online-waiting-for-host'
  | 'online-multiple-hosts-detected'
  | 'online-code-version-mismatch'
  | 'online-machine-id-conflict'
  | 'online-machine-unconfigured'
  | 'online-host-unconfigured'
  | 'online-ballot-hash-mismatch'
  /** The host's results are marked official, so it accepts no more CVRs. */
  | 'online-results-official'
  /** The host is locked to the other test/official ballot mode. */
  | 'online-invalid-mode'
  | 'online-host-detected';

/**
 * The scanner's current connection state and, once exactly one host has been
 * found on the network, details about that host. Discriminated on `status` so
 * each state carries exactly the details it has.
 */
export type NetworkConnectionInfo =
  | {
      status:
        | 'offline'
        | 'online-waiting-for-host'
        | 'online-multiple-hosts-detected';
    }
  | {
      status:
        | 'online-code-version-mismatch'
        | 'online-machine-id-conflict'
        | 'online-machine-unconfigured'
        | 'online-host-unconfigured'
        | 'online-ballot-hash-mismatch'
        | 'online-results-official';
      /** Machine ID of the detected host, parsed from its avahi service name. */
      hostMachineId: string;
    }
  | {
      status: 'online-invalid-mode';
      hostMachineId: string;
      /** The ballot mode the host's existing CVRs lock it to. */
      hostCvrFileMode: 'test' | 'official';
    }
  | {
      status: 'online-host-detected';
      hostMachineId: string;
      /** Address of the host's peer API, used by the CVR sync loop. */
      hostAddress: string;
    };

/** The scanner's network status, as reported to the frontend. */
export interface NetworkStatus {
  isEnabled: boolean;
  connection: NetworkConnectionInfo;
}

export interface DoubleFeedEjectionStatus {
  /** Whether the attached kind of scanner can send double-fed sheets to a separate tray. */
  isSupported: boolean;
  isEnabled: boolean;
}

export interface ImprintingStatus {
  isImprinterDetected: boolean;
  isImprintingEnabled: boolean;
}
