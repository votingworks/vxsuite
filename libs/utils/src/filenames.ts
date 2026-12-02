import { type Election, MachineId, maybeParse } from '@votingworks/types';
import {
  assert,
  type EnumValues,
  type Optional,
  throwIllegalValue,
} from '@votingworks/basics';
import { DateTime } from 'luxon';

export const SECTION_SEPARATOR = '__';
const SUBSECTION_SEPARATOR = '_';
const WORD_SEPARATOR = '-';
const TIME_FORMAT_STRING = `yyyy${WORD_SEPARATOR}MM${WORD_SEPARATOR}dd${SUBSECTION_SEPARATOR}HH${WORD_SEPARATOR}mm${WORD_SEPARATOR}ss`;

/**
 * The USB drive directory VxAdmin writes configuration packages to and all
 * other machines read them from.
 */
export const CONFIGURATION_PACKAGE_FOLDER = 'configuration-packages';

/**
 * The directory configuration packages were written to before they were renamed
 * from "election packages". Machines still read it so that a USB drive prepared
 * by an older VxAdmin configures a newer machine. Remove in v4.2, once no
 * supported VxAdmin writes it.
 */
export const LEGACY_CONFIGURATION_PACKAGE_FOLDER = 'election-packages';
export const SCANNER_RESULTS_FOLDER = 'cast-vote-records';
export const REPORT_FOLDER = 'reports';
export const TEST_FILE_PREFIX = 'TEST';

export interface CastVoteRecordExportDirectoryNameComponents {
  inTestMode: boolean;
  machineId: string;
  time: Date;
}

export function sanitizeStringForFilename(
  input: string,
  { replaceInvalidCharsWith = '', defaultValue = 'placeholder' } = {}
): string {
  const sanitized = input
    .replace(/[^a-z0-9]+/gi, replaceInvalidCharsWith)
    .replace(/(^-|-$)+/g, '')
    .toLocaleLowerCase();
  // @coverage-defer
  return sanitized.trim().length === 0 ? defaultValue : sanitized;
}

export function generateElectionBasedSubfolderName(
  election: Pick<Election, 'title'> & {
    jurisdiction: Pick<Election['jurisdiction'], 'name'>;
  },
  ballotHash: string
): string {
  const jurisdictionCountyName = sanitizeStringForFilename(
    election.jurisdiction.name,
    {
      replaceInvalidCharsWith: WORD_SEPARATOR,
      defaultValue: 'county',
    }
  );
  const electionTitle = sanitizeStringForFilename(election.title, {
    replaceInvalidCharsWith: WORD_SEPARATOR,
    defaultValue: 'election',
  });
  return `${`${jurisdictionCountyName}${SUBSECTION_SEPARATOR}${electionTitle}`.toLocaleLowerCase()}${SUBSECTION_SEPARATOR}${ballotHash.slice(
    0,
    10
  )}`;
}

// @coverage-defer
export function generateFileTimeSuffix(time: Date = new Date()): string {
  return DateTime.fromJSDate(time).toFormat(TIME_FORMAT_STRING);
}

/* Generate the name for a configuration package */
export function generateFilenameForConfigurationPackage(
  // @coverage-defer
  time: Date = new Date()
): string {
  const timeSuffix = generateFileTimeSuffix(time);
  return `configuration-package${SECTION_SEPARATOR}${timeSuffix}.zip`;
}

/* Describes different formats of the log file. */
export const LogFileType = {
  Raw: 'raw',
  Cdf: 'cdf',
} as const;

/* Describes different formats of the log file. */
export type LogFileType = EnumValues<typeof LogFileType>;

/**
 * Generates a filename for the logs file.
 * @param logFileName Name of the log file being exported
 * @param time Optional for the time we are generating the filename, defaults to the current time.
 * @returns string filename i.e. "vx-logs_timestamp.log"
 */
export function generateLogFilename(
  logFileName: string,
  fileType: LogFileType,
  time: Date = new Date()
): string {
  const timeSuffix = generateFileTimeSuffix(time);
  switch (fileType) {
    case LogFileType.Raw:
      return `${logFileName}${SUBSECTION_SEPARATOR}${timeSuffix}.log`;
    case LogFileType.Cdf:
      return `${logFileName}${WORD_SEPARATOR}cdf${SUBSECTION_SEPARATOR}${timeSuffix}.json`;
    default:
      throwIllegalValue(fileType);
  }
}

/**
 * Generates a name for a cast vote record export directory
 */
export function generateCastVoteRecordExportDirectoryName({
  inTestMode,
  machineId,
  // @coverage-defer
  time = new Date(),
}: Omit<CastVoteRecordExportDirectoryNameComponents, 'time'> & {
  time?: Date;
}): string {
  const machineString = [
    'machine',
    maybeParse(MachineId, machineId) ?? sanitizeStringForFilename(machineId),
  ].join(SUBSECTION_SEPARATOR);
  const timeSuffix = generateFileTimeSuffix(time);
  const directoryNameComponents = [machineString, timeSuffix];
  if (inTestMode) {
    directoryNameComponents.unshift(TEST_FILE_PREFIX);
  }
  return directoryNameComponents.join(SECTION_SEPARATOR);
}

/**
 * Extracts information about a cast vote record export from the export directory name
 */
export function parseCastVoteRecordReportExportDirectoryName(
  exportDirectoryName: string
): Optional<CastVoteRecordExportDirectoryNameComponents> {
  const sections = exportDirectoryName.split(SECTION_SEPARATOR);
  const inTestMode = sections.length === 3 && sections[0] === TEST_FILE_PREFIX;
  const postTestPrefixSections = inTestMode ? sections.slice(1) : sections;
  if (postTestPrefixSections.length !== 2) {
    return;
  }
  assert(postTestPrefixSections[0] !== undefined);
  assert(postTestPrefixSections[1] !== undefined);

  const machineString = postTestPrefixSections[0];
  const machineSubsections = machineString.split(SUBSECTION_SEPARATOR);
  if (machineSubsections.length !== 2 || machineSubsections[0] !== 'machine') {
    return;
  }
  assert(machineSubsections[1] !== undefined);
  const machineId = machineSubsections[1];

  const timeString = postTestPrefixSections[1];
  const dateTime = DateTime.fromFormat(timeString, TIME_FORMAT_STRING);
  if (!dateTime.isValid) {
    return;
  }
  const time = dateTime.toJSDate();

  return {
    inTestMode,
    machineId,
    time,
  };
}

export function generateReadinessReportFilename({
  machineId,
  generatedAtTime,
}: {
  machineId: string;
  generatedAtTime: Date;
}): string {
  return `readiness-report__${machineId}__${generateFileTimeSuffix(
    generatedAtTime
  )}.pdf`;
}
