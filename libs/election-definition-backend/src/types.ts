import type { DateWithoutTime } from '@votingworks/basics';
import {
  type Contest,
  type ContestId,
  DateWithoutTimeSchema,
  type District,
  type DistrictId,
  type ElectionId,
  ElectionIdSchema,
  type ElectionType,
  ElectionTypeSchema,
  type HmpbBallotPaperSize,
  type LanguageCode,
  LanguageCodeSchema,
  type Party,
  type PartyId,
  type PollingPlace,
  type Precinct,
  type PrecinctId,
  type PrecinctRegisteredVoterCountByPartyEntry,
  type PrimaryElectionType,
  PrimaryElectionTypeSchema,
} from '@votingworks/types';
import { z } from 'zod/v4';

export type ExternalElectionSource = 'ms-sems';

export interface ElectionInfo {
  electionId: ElectionId;
  type: ElectionType;
  primaryType: PrimaryElectionType | null;
  date: DateWithoutTime;
  title: string;
  state: string;
  jurisdictionName: string;
  seal: string;
  languageCodes: LanguageCode[];
  signatureImage?: string;
  signatureCaption?: string;
  externalSource?: ExternalElectionSource;
}

export type ElectionInfoUpdate = Omit<ElectionInfo, 'externalSource'>;

const TextInput = z
  .string()
  .transform((s) => s.trim())
  .refine((s) => s.length > 0);

export const ElectionInfoUpdateSchema = z
  .object({
    electionId: ElectionIdSchema,
    type: ElectionTypeSchema,
    primaryType: PrimaryElectionTypeSchema.nullable(),
    date: DateWithoutTimeSchema,
    title: TextInput,
    state: TextInput,
    jurisdictionName: TextInput,
    seal: z.string(),
    signatureImage: z.string().optional(),
    signatureCaption: z.string().optional(),
    languageCodes: z.array(LanguageCodeSchema),
  })
  .check((ctx) => {
    const info = ctx.value;
    if (info.type === 'general' && !!info.primaryType) {
      ctx.issues.push({
        code: 'custom',
        input: info,
        message: 'primary type must not be set for general elections',
        path: ['primaryType'],
      });
    }

    if (info.type === 'primary' && !info.primaryType) {
      ctx.issues.push({
        code: 'custom',
        input: info,
        message: 'primary type is required for primary elections',
        path: ['primaryType'],
      });
    }
  }) satisfies z.ZodType<ElectionInfoUpdate>;

export interface DistrictsUpdate {
  readonly electionId: ElectionId;
  readonly deletedDistrictIds?: DistrictId[];
  readonly newDistricts?: District[];
  readonly updatedDistricts?: District[];
}

export interface PartiesUpdate {
  readonly electionId: ElectionId;
  readonly deletedPartyIds?: PartyId[];
  readonly newParties?: Party[];
  readonly updatedParties?: Party[];
}

export interface BallotLayoutSettings {
  readonly paperSize: HmpbBallotPaperSize;
  readonly compact: boolean;
}

export interface BallotLayoutSettingsUpdate extends BallotLayoutSettings {
  readonly electionId: ElectionId;
}

export interface ContestCreate {
  readonly electionId: ElectionId;
  readonly newContest: Contest;
}

export interface ContestUpdate {
  readonly electionId: ElectionId;
  readonly updatedContest: Contest;
}

export interface ContestsReorder {
  readonly electionId: ElectionId;
  readonly contestIds: ContestId[];
}

export interface ContestDelete {
  readonly electionId: ElectionId;
  readonly contestId: ContestId;
}

export interface PrecinctCreate {
  readonly electionId: ElectionId;
  readonly newPrecinct: Precinct;
  readonly registeredVoterCounts?: PrecinctRegisteredVoterCountByPartyEntry;
}

export interface PrecinctUpdate {
  readonly electionId: ElectionId;
  readonly updatedPrecinct: Precinct;
  readonly registeredVoterCounts?: PrecinctRegisteredVoterCountByPartyEntry;
}

export interface PrecinctRegisteredVoterCounts {
  readonly precinctId: PrecinctId;
  readonly registeredVoterCounts?: PrecinctRegisteredVoterCountByPartyEntry;
}

/**
 * Replaces the registered voter counts of each listed precinct, clearing them
 * where `registeredVoterCounts` is omitted. Unlisted precincts are unchanged.
 */
export interface RegisteredVoterCountsUpdate {
  readonly electionId: ElectionId;
  readonly precincts: readonly PrecinctRegisteredVoterCounts[];
}

export interface PrecinctDelete {
  readonly electionId: ElectionId;
  readonly precinctId: PrecinctId;
}

export interface PollingPlaceSet {
  readonly electionId: ElectionId;
  readonly place: PollingPlace;
}

export interface PollingPlaceDelete {
  readonly electionId: ElectionId;
  readonly id: string;
}
