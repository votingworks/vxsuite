import type { Result } from '@votingworks/basics';
import { z } from 'zod/v4';
import { AdjudicationReasonSchema } from './election.ts';
import {
  DEFAULT_INACTIVE_SESSION_TIME_LIMIT_MINUTES,
  DEFAULT_NUM_INCORRECT_PIN_ATTEMPTS_ALLOWED_BEFORE_CARD_LOCKOUT,
  DEFAULT_OVERALL_SESSION_TIME_LIMIT_HOURS,
  DEFAULT_STARTING_CARD_LOCKOUT_DURATION_SECONDS,
  type InactiveSessionTimeLimitMinutes,
  InactiveSessionTimeLimitMinutesSchema,
  type NumIncorrectPinAttemptsAllowedBeforeCardLockout,
  NumIncorrectPinAttemptsAllowedBeforeCardLockoutSchema,
  type OverallSessionTimeLimitHours,
  OverallSessionTimeLimitHoursSchema,
  type StartingCardLockoutDurationSeconds,
  StartingCardLockoutDurationSecondsSchema,
} from './auth/index.ts';
import { safeParseJson } from './generic.ts';

interface AuthSettings {
  readonly arePollWorkerCardPinsEnabled: boolean;
  readonly inactiveSessionTimeLimitMinutes: InactiveSessionTimeLimitMinutes;
  readonly numIncorrectPinAttemptsAllowedBeforeCardLockout: NumIncorrectPinAttemptsAllowedBeforeCardLockout;
  readonly overallSessionTimeLimitHours: OverallSessionTimeLimitHours;
  readonly startingCardLockoutDurationSeconds: StartingCardLockoutDurationSeconds;
}

const AuthSettingsSchema: z.ZodType<AuthSettings> = z.object({
  arePollWorkerCardPinsEnabled: z.boolean(),
  inactiveSessionTimeLimitMinutes: InactiveSessionTimeLimitMinutesSchema,
  numIncorrectPinAttemptsAllowedBeforeCardLockout:
    NumIncorrectPinAttemptsAllowedBeforeCardLockoutSchema,
  overallSessionTimeLimitHours: OverallSessionTimeLimitHoursSchema,
  startingCardLockoutDurationSeconds: StartingCardLockoutDurationSecondsSchema,
});

/**
 * Timing-mark pitch on letter paper. The grid is nominally four marks per inch,
 * but the scan margins and mark size make cells 6.095mm wide, and their height
 * depends on the paper size.
 */
const LETTER_GRID_COLUMN_MM = 6.095;
const LETTER_GRID_ROW_MM = 6.734;

/**
 * Area of the write-in box on the New Hampshire state ballot templates, 4.3 by
 * 0.9 grid units on letter paper, the smallest in use. Fractional write-in
 * thresholds from before the threshold was an ink area are rescaled against it,
 * so no box becomes less sensitive than it was.
 */
const REFERENCE_WRITE_IN_AREA_MM2 =
  4.3 * LETTER_GRID_COLUMN_MM * 0.9 * LETTER_GRID_ROW_MM;

/** Converts a legacy fraction-of-the-box write-in threshold to an ink area. */
export function legacyWriteInAreaFractionToMm2(fraction: number): number {
  return Math.round(fraction * REFERENCE_WRITE_IN_AREA_MM2 * 100) / 100;
}

const DEFAULT_UNMARKED_WRITE_IN_INK_AREA_MM2 = 4;

export interface MarkThresholds {
  readonly marginal: number;
  readonly definite: number;
  /** How much ink, in mm², a write-in area must hold to count as a write-in. */
  readonly writeInInkAreaMm2: number;
}

export const MarkThresholdsSchema: z.ZodType<MarkThresholds> = z
  .object({
    marginal: z.number().min(0).max(1),
    definite: z.number().min(0).max(1),
    writeInInkAreaMm2: z.number().min(0).optional(),
    /** A fraction of the write-in area, from before the threshold was an ink area. */
    writeInTextArea: z.number().min(0).max(1).optional(),
  })
  .refine(
    ({ marginal, definite }) => marginal <= definite,
    'marginal mark threshold must be less than or equal to definite mark threshold'
  )
  .transform(
    ({
      writeInTextArea,
      writeInInkAreaMm2,
      ...thresholds
    }): MarkThresholds => ({
      ...thresholds,
      writeInInkAreaMm2:
        writeInInkAreaMm2 ??
        (writeInTextArea === undefined
          ? DEFAULT_UNMARKED_WRITE_IN_INK_AREA_MM2
          : legacyWriteInAreaFractionToMm2(writeInTextArea)),
    })
  );

const PRINT_MODES = [
  'bubble_ballot',
  'marks_on_preprinted_ballot',
  'summary',
] as const;

/**
 * - `bubble_ballot`: Full HMPBs, printed on blank sheets, with votes marked.
 * - `marks_on_preprinted_ballot`: Bubble marks only, on preprinted HMPB sheets.
 * - `summary`: Summary ballot, printed on blank sheets, with QR-encoded votes.
 *
 * Only applies to VxMark. VxMarkScan always prints summary ballots.
 */
export type BmdPrintMode = (typeof PRINT_MODES)[number];

/**
 * Default cumulative width threshold for vertical streak detection in pixels.
 * See {@link SystemSettings.maxCumulativeStreakWidth}.
 *
 * NOTE: This value must match DEFAULT_MAX_CUMULATIVE_STREAK_WIDTH in
 * libs/ballot-interpreter/rust/src/interpret.rs
 */
export const DEFAULT_MAX_CUMULATIVE_STREAK_WIDTH = 5;

/**
 * Default retry threshold for vertical streak detection in pixels when timing marks fail.
 * See {@link SystemSettings.retryStreakWidthThreshold}.
 *
 * NOTE: This value must match DEFAULT_RETRY_STREAK_WIDTH_THRESHOLD in
 * libs/ballot-interpreter/rust/src/interpret.rs
 */
export const DEFAULT_RETRY_STREAK_WIDTH_THRESHOLD = 1;

const BALLOT_IMAGE_BIT_DEPTHS = [1, 2, 8] as const;

/**
 * Bits per pixel of the grayscale PNGs that VxScan and VxCentralScan save for
 * scanned HMPB sheets. See {@link SystemSettings.ballotImageBitDepth}.
 */
export type BallotImageBitDepth = (typeof BALLOT_IMAGE_BIT_DEPTHS)[number];

/**
 * NOTE: This value must match the default `BallotImageBitDepth` in
 * libs/ballot-interpreter/rust/src/image_utils.rs
 */
export const DEFAULT_BALLOT_IMAGE_BIT_DEPTH: BallotImageBitDepth = 2;

/**
 * See {@link SystemSettings.tallyReportMinimumBallotCount}.
 */
export const DEFAULT_TALLY_REPORT_MINIMUM_BALLOT_COUNT = 10;

export const SystemSettingsSchema = z
  .object({
    allowOfficialBallotsInTestMode: z.boolean().optional(),
    auth: AuthSettingsSchema,
    markThresholds: MarkThresholdsSchema,
    bitonalThreshold: z.number().min(0).max(100).optional(),
    adminAdjudicationReasons: z.array(z.lazy(() => AdjudicationReasonSchema)),

    /**
     * When enabled, ballot adjudication in VxAdmin only shows and allows
     * editing contests that were flagged for adjudication rather than
     * allowing edits to any contest on the ballot.
     */
    limitAdminAdjudicationToFlaggedContests: z.boolean().optional(),

    /**
     * When enabled, ballots scanned on VxCentralScan that require adjudication
     * in VxAdmin are excluded from tally results until they have been
     * adjudicated.
     */
    countCentralScanBallotsOnlyAfterAdjudication: z.boolean().optional(),

    centralScanAdjudicationReasons: z.array(
      z.lazy(() => AdjudicationReasonSchema)
    ),
    precinctScanAdjudicationReasons: z.array(
      z.lazy(() => AdjudicationReasonSchema)
    ),
    disallowCastingOvervotes: z.boolean(),
    precinctScanEnableShoeshineMode: z.boolean().optional(),

    /**
     * Includes redundant metadata in cast vote record reports, increasing export size and
     * import/export time (required for CDF).
     */
    castVoteRecordsIncludeRedundantMetadata: z.boolean().optional(),

    /**
     * Disables vertical streak detection when scanning. This should only be used
     * as a workaround in case the ballots have a design that triggers false
     * positives.
     */
    disableVerticalStreakDetection: z.boolean().optional(),

    /**
     * The cumulative width threshold in pixels for vertical streak detection.
     * If the total width of detected streaks exceeds this threshold, the ballot
     * will be rejected with a "scanner needs cleaning" error.
     */
    maxCumulativeStreakWidth: z
      .number()
      .int()
      .min(1)
      .default(DEFAULT_MAX_CUMULATIVE_STREAK_WIDTH),

    /**
     * When timing marks cannot be found on a ballot, retry streak detection with
     * this lower threshold. If streaks are detected at this threshold, the ballot
     * will be rejected as "scanner needs cleaning" rather than "unreadable".
     * This helps differentiate between truly unreadable ballots and ballots that
     * are unreadable due to minor streaks. Must be less than maxCumulativeStreakWidth
     * (retrying with the same threshold would be pointless since detection is deterministic).
     */
    retryStreakWidthThreshold: z
      .number()
      .int()
      .min(1)
      .default(DEFAULT_RETRY_STREAK_WIDTH_THRESHOLD),

    /**
     * Bit depth of the ballot images saved when scanning HMPBs. 1-bit images
     * are black and white and smallest; 2-bit images (the default) add two
     * gray levels so that anti-aliased edges and light marks such as pencil
     * remain visible during adjudication, at roughly twice the size; 8-bit
     * images keep the full grayscale scan at many times the size.
     */
    ballotImageBitDepth: z.literal(BALLOT_IMAGE_BIT_DEPTHS).optional(),

    /**
     * Enables quick results reporting and provides the server URL to post results to.
     */
    quickResultsReportingUrl: z.string().optional(),

    /**
     * Turns on the VxScan feature to read ballot IDs from HMPB QR codes, encrypt
     * them, and export them to CVRs (to be used for post-election auditing).
     */
    precinctScanEnableBallotAuditIds: z.boolean().optional(),

    /**
     * We detect the print scale of ballots and reject those with a detected scale less than
     * {@link DEFAULT_MINIMUM_DETECTED_BALLOT_SCALE} to prevent issues with bubble scoring on ballots
     * that are printed at too low of a scale. This setting allows overriding that default value. The
     * check can be essentially disabled by setting this value to 0.
     */
    minimumDetectedBallotScaleOverride: z.number().min(0.0).max(1.0).optional(),

    /**
     * The BMD print mode for the election.
     * See {@link BmdPrintMode}.
     */
    bmdPrintMode: z.enum(PRINT_MODES).optional(),

    /**
     * Exports phonetic transliterations of candidate names for ballot languages
     * written in a non-Latin script (see NEEDS_TRANSLITERATED_NAMES).
     */
    shouldTransliterateCandidateNames: z.boolean().optional(),

    /**
     * Disables the VxScan alarms triggered when USB drives are removed or the scanner cover is
     * opened while polls are open. These alarms can be silenced by inserting a smart card, but
     * forgetting to do so before performing a routine action like scanner cleaning could cause
     * unnecessary worry in a polling place. We're accordingly giving election officials the option
     * to disable these alarms completely.
     */
    precinctScanDisableAlarms: z.boolean().optional(),

    /**
     * Disables the blocking system limit checks and allows usage of elections that exceed system
     * limits. The checks run wherever a package is opened: on VxAdmin when it imports an election
     * package, and on each machine as it configures itself from a configuration package.
     */
    disableSystemLimitChecks: z.boolean().optional(),

    /**
     * Disables the help buttons on voter-facing screens. We are required to include these buttons
     * for cert but also believe that they are superfluous and clutter the screen.
     */
    disableVoterHelpButtons: z.boolean().optional(),

    /**
     * Enables QR barcode scanning to activate ballot styles on VxMark. When enabled,
     * scanning a QR code will automatically start a voter session with the first
     * available ballot style for the configured precinct.
     */
    bmdEnableQrBallotActivation: z.boolean().optional(),

    /**
     * Enables the button to print a write-in image report on the VxScan poll worker screen after
     * polls are closed. If omitted, the button is not shown.
     */
    precinctScanEnableWriteInImageReport: z.boolean().optional(),

    /**
     * Disables screen reader audio on VxScan to minimize performance overhead if a customer will
     * not be using headphones with VxScan.
     */
    precinctScanDisableScreenReaderAudio: z.boolean().optional(),

    /**
     * The date and time at which polls close on election day, stored as an
     * ISO 8601 time string.
     * The date is assumed to be the election definition's election day.
     * Interpreted in the local time of the machine.
     */
    electionDayPollsCloseTime: z.iso.time().optional(),

    /**
     * When true, machines with a close-polls action (VxScan, VxMark, VxMarkScan)
     * will block poll workers from closing polls before
     * {@link SystemSettings.electionDayPollsCloseTime}.
     */
    disallowClosingPollsBeforeElectionDayPollsCloseTime: z.boolean().optional(),

    /**
     * When true, VxAdmin will block tabulation before
     * {@link SystemSettings.electionDayPollsCloseTime} has passed.
     */
    disallowVxAdminTabulationBeforeElectionDayPollsCloseTime: z
      .boolean()
      .optional(),

    /**
     * Enables qualified write-in candidate mode. When enabled, write-in
     * adjudication in VxAdmin is restricted to a pre-defined list of qualified
     * candidates managed in VxAdmin, rather than allowing ad-hoc candidate
     * creation.
     */
    areWriteInCandidatesQualified: z.boolean().optional(),

    /**
     * The number of copies of each polls report that VxScan prints automatically.
     * If omitted, a single copy is printed.
     */
    precinctScanNumberOfReportCopies: z.number().int().min(1).optional(),

    /**
     * Enables early voting features in VxScan and VxAdmin, e.g., setting a
     * ballot casting mode of "Early Voting" on VxScan and tabulating early
     * voting results separately in VxAdmin.
     */
    enableEarlyVoting: z.boolean().optional(),

    /**
     * Enables test deck printing functionality on VxPrint and VxMark.
     */
    enableTestDeckPrinting: z.boolean().optional(),

    /**
     * Allows printing blank (unmarked) ballots from VxMark.
     */
    allowPrintingBlankBallotsFromVxMark: z.boolean().optional(),

    /**
     * [WIP] Enables splitting the election definition into separate files to
     * support counties with large elections (mainly WRT ballot style count).
     */
    splitElectionDefinition: z.boolean().optional(),

    /**
     * Enables the poll worker role for VxCentralScan, which is disabled by
     * default.
     */
    centralScanEnablePollWorkerRole: z.boolean().optional(),

    /**
     * Includes signature lines on reports generated by VxAdmin.
     */
    includeSignatureLinesOnVxAdminReports: z.boolean().optional(),

    /**
     * VxAdmin tally report sections with more than zero but fewer than this
     * many ballots are a voter privacy risk.
     */
    tallyReportMinimumBallotCount: z.number().int().min(1).optional(),

    /**
     * Redacts VxAdmin tally report sections with fewer ballots than
     * {@link SystemSettings.tallyReportMinimumBallotCount}.
     */
    redactTallyReportsBelowMinimumBallotCount: z.boolean().optional(),
  })
  .refine(
    (settings) =>
      !settings.disallowClosingPollsBeforeElectionDayPollsCloseTime ||
      settings.electionDayPollsCloseTime !== undefined,
    {
      message:
        'Election day polls close time must be set when disallowing closing polls before that time',
      path: ['disallowClosingPollsBeforeElectionDayPollsCloseTime'],
    }
  )
  .refine(
    (settings) =>
      !settings.disallowVxAdminTabulationBeforeElectionDayPollsCloseTime ||
      settings.electionDayPollsCloseTime !== undefined,
    {
      message:
        'Election day polls close time must be set when disallowing VxAdmin tabulation before that time',
      path: ['disallowVxAdminTabulationBeforeElectionDayPollsCloseTime'],
    }
  )
  .refine(
    (settings) => {
      // Validate that retry streak threshold is strictly less than max cumulative streak width
      // since retrying with the same threshold would be pointless (deterministic check)
      const maxWidth =
        settings.maxCumulativeStreakWidth ??
        // @coverage-defer
        DEFAULT_MAX_CUMULATIVE_STREAK_WIDTH;
      const retryThreshold =
        settings.retryStreakWidthThreshold ??
        // @coverage-defer
        DEFAULT_RETRY_STREAK_WIDTH_THRESHOLD;
      return retryThreshold < maxWidth;
    },
    {
      message:
        'Retry streak width threshold must be less than max cumulative streak width',
      path: ['retryStreakWidthThreshold'],
    }
  )
  .readonly();

/**
 * Settings for various parts of the system that are not part of the election
 * definition. These settings can be changed without changing the ballot hash
 * (and therefore not needing to reprint ballots, for example).
 */
// Use interface form so TypeScript names the type (not its expansion) at usage
// sites; otherwise references to private types like `AuthSettings` would leak.

export interface SystemSettings extends z.infer<typeof SystemSettingsSchema> {}
// To enforce that this type matches its schema exactly, we infer the type from
// the schema rather than defining them in parallel. We use this approach for
// top-level schemas for input to the certified system to ensure that the data
// exported from VxHub exactly matches what the machines parse as input.

/**
 * Parses `value` as JSON `SystemSettings` or returns an error if input is malformed
 */
export function safeParseSystemSettings(
  value: string
): Result<SystemSettings, z.ZodError | SyntaxError> {
  return safeParseJson(value, SystemSettingsSchema);
}

/**
 * These are our defaults assuming marginal mark adjudication is disabled. The marginal threshold
 * is irrelevant in this case.
 */
export const DEFAULT_MARK_THRESHOLDS: Readonly<MarkThresholds> = {
  marginal: 0.05,
  definite: 0.07,
  writeInInkAreaMm2: DEFAULT_UNMARKED_WRITE_IN_INK_AREA_MM2,
};

/**
 * These are our defaults assuming marginal mark adjudication is enabled. Anything between the
 * marginal and definite thresholds will be considered a marginal mark.
 */
export const DEFAULT_MARK_THRESHOLDS_MARGINAL_MARK_ADJUDICATION_ENABLED: Readonly<MarkThresholds> =
  {
    marginal: 0.05,
    definite: 0.1,
    writeInInkAreaMm2: DEFAULT_UNMARKED_WRITE_IN_INK_AREA_MM2,
  };

/**
 * See {@link SystemSettings.minimumDetectedBallotScaleOverride} for more context. Landed on this
 * as a good default through empirical testing.
 */
export const DEFAULT_MINIMUM_DETECTED_BALLOT_SCALE = 0.985;

/**
 * For actual customer-specific defaults, see apps/hub/backend/src/system_settings.ts.
 */
export const DEFAULT_SYSTEM_SETTINGS: SystemSettings = {
  auth: {
    arePollWorkerCardPinsEnabled: false,
    inactiveSessionTimeLimitMinutes:
      DEFAULT_INACTIVE_SESSION_TIME_LIMIT_MINUTES,
    numIncorrectPinAttemptsAllowedBeforeCardLockout:
      DEFAULT_NUM_INCORRECT_PIN_ATTEMPTS_ALLOWED_BEFORE_CARD_LOCKOUT,
    overallSessionTimeLimitHours: DEFAULT_OVERALL_SESSION_TIME_LIMIT_HOURS,
    startingCardLockoutDurationSeconds:
      DEFAULT_STARTING_CARD_LOCKOUT_DURATION_SECONDS,
  },

  markThresholds: DEFAULT_MARK_THRESHOLDS,

  precinctScanAdjudicationReasons: [],
  disallowCastingOvervotes: false,
  centralScanAdjudicationReasons: [],
  adminAdjudicationReasons: [],

  maxCumulativeStreakWidth: DEFAULT_MAX_CUMULATIVE_STREAK_WIDTH,
  retryStreakWidthThreshold: DEFAULT_RETRY_STREAK_WIDTH_THRESHOLD,
};

/**
 * Returns the tally report minimum ballot count, falling back to the default.
 */
export function getTallyReportMinimumBallotCount(
  systemSettings: SystemSettings
): number {
  return (
    systemSettings.tallyReportMinimumBallotCount ??
    DEFAULT_TALLY_REPORT_MINIMUM_BALLOT_COUNT
  );
}

/**
 * Returns the ballot count below which tally report contests are redacted, or
 * `undefined` if tally reports are not redacted.
 */
export function getRedactBelowBallotCount(
  systemSettings: SystemSettings
): number | undefined {
  return systemSettings.redactTallyReportsBelowMinimumBallotCount
    ? getTallyReportMinimumBallotCount(systemSettings)
    : undefined;
}
