import z from 'zod/v4';
import type { EnumValues } from '@votingworks/basics';
import {
  type BallotStyleId,
  BallotStyleIdSchema,
  BallotTypeSchema,
  type ContestId,
  type ElectionDefinition,
  type ElectionDefinitionWithData,
  type PrecinctId,
  PrecinctIdSchema,
} from './election.ts';
import type { SystemSettings } from './system_settings.ts';
import type { ElectionPackageMetadata } from './election_package_metadata.ts';
import type {
  ElectionRegisteredVoterCounts,
  ElectionRegisteredVoterCountsByParty,
} from './registered_voter_counts.ts';
import type { UiStringAudioIdsPackage } from './ui_string_audio_ids.ts';
import type { UiStringsPackage } from './ui_string_translations.ts';
import { BALLOT_MODES, type BaseBallotProps } from './hmpb.ts';

export const ElectionPackageFileName = {
  APP_STRINGS: 'appStrings.json',
  AUDIO_CLIPS: 'audioClips.jsonl',
  AUDIO_IDS: 'audioIds.json',
  BALLOT_POSITIONS: 'ballotPositions.jsonl',
  BALLOTS: 'ballots.jsonl',
  CANDIDATE_ORDERINGS: 'candidateOrderings.jsonl',
  ELECTION: 'election.json',
  METADATA: 'metadata.json',
  REGISTERED_VOTER_COUNTS: 'registeredVoterCounts.json',
  REGISTERED_VOTER_COUNTS_BY_PARTY: 'registeredVoterCountsByParty.json',
  SYSTEM_SETTINGS: 'systemSettings.json',
} as const;

export type ElectionPackageFileName = EnumValues<
  typeof ElectionPackageFileName
>;

export interface ElectionPackage {
  electionDefinition: ElectionDefinition;
  metadata: ElectionPackageMetadata;
  registeredVoterCounts?: ElectionRegisteredVoterCounts;
  registeredVoterCountsByParty?: ElectionRegisteredVoterCountsByParty;
  systemSettings: SystemSettings;
  uiStringAudioIds: UiStringAudioIdsPackage;
  uiStrings: UiStringsPackage;
}

/** An election package whose election definition carries its original bytes. */
export interface ElectionPackageWithData extends ElectionPackage {
  electionDefinition: ElectionDefinitionWithData;
}

export interface BallotStyleData {
  ballotStyleId: BallotStyleId;
  contestIds: ContestId[];
  precinctId: PrecinctId;
}

export interface BallotConfig extends BallotStyleData {
  filename: string;
  layoutFilename: string;
  isLiveMode: boolean;
  isAbsentee: boolean;
}

export interface EncodedBallotEntry extends Omit<
  BaseBallotProps,
  'ballotStyle' | 'election'
> {
  ballotStyleId: BallotStyleId;
  encodedBallot: string; // A base64-encoded ballot PDF
}

/**
 * A single ballot record in the ballots JSONL file in an election package.
 */
export const EncodedBallotEntrySchema: z.ZodType<EncodedBallotEntry> = z.object(
  {
    ballotStyleId: BallotStyleIdSchema,
    precinctId: PrecinctIdSchema,
    ballotType: BallotTypeSchema,
    ballotMode: z.enum(BALLOT_MODES),
    watermark: z.string().optional(),
    compact: z.boolean().optional(),
    ballotAuditId: z.string().optional(),
    encodedBallot: z.string(),
  }
);
