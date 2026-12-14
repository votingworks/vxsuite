import {
  type Optional,
  type DateWithoutTime,
  deepEqual,
  type EnumValues,
} from '@votingworks/basics';
import { z } from 'zod/v4';
import {
  Sha256Hash,
  type Id,
  IdSchema,
  type Iso8601Timestamp,
  DateWithoutTimeSchema,
} from './generic.ts';
import {
  type Offset,
  OffsetSchema,
  type Rect,
  RectSchema,
  type Size,
  SizeSchema,
} from './geometry.ts';
import {
  type UiStringsPackage,
  UiStringsPackageSchema,
} from './ui_string_translations.ts';

// Generic
function* findDuplicateIds<T extends { id: unknown }>(
  identifiables: Iterable<T>
): Generator<[number, T['id']]> {
  const knownIds = new Set<T['id']>();

  for (const [index, { id }] of [...identifiables].entries()) {
    if (knownIds.has(id)) {
      yield [index, id];
    } else {
      knownIds.add(id);
    }
  }
}

export type PartyId = string;
export const PartyIdSchema = IdSchema;
export interface Party {
  readonly id: PartyId;
  readonly name: string;
  readonly fullName: string;
  readonly abbrev: string;
}
export const PartySchema: z.ZodSchema<Party> = z.object({
  id: PartyIdSchema,
  name: z.string().nonempty(),
  fullName: z.string().nonempty(),
  abbrev: z.string().nonempty(),
});

export type Parties = readonly Party[];
export const PartiesSchema: z.ZodSchema<Parties> = z
  .array(PartySchema)
  .check((ctx) => {
    const parties = ctx.value;
    for (const [index, id] of findDuplicateIds(parties)) {
      ctx.issues.push({
        code: 'custom',
        path: [index, 'id'],
        message: `Duplicate party '${id}' found.`,
        input: parties,
      });
    }
  });

export type DistrictId = string;
export const DistrictIdSchema = IdSchema;
export interface District {
  readonly id: DistrictId;
  readonly name: string;
}
export const DistrictSchema: z.ZodSchema<District> = z.object({
  id: DistrictIdSchema,
  name: z.string().nonempty(),
});
export const DistrictsSchema = z
  .array(DistrictSchema)
  .nonempty()
  .check((ctx) => {
    const districts = ctx.value;
    for (const [index, id] of findDuplicateIds(districts)) {
      ctx.issues.push({
        code: 'custom',
        path: [index, 'id'],
        message: `Duplicate district '${id}' found.`,
        input: districts,
      });
    }
  });

// Candidates
export type WriteInId = `write-in` | `write-in-${string}`;
export const WriteInIdSchema = z
  .string()
  .nonempty()
  .refine(
    (id) => /^write-in(-.+)?$/.test(id),
    `Write-In ID does not match expected format.`
  ) as z.ZodSchema<WriteInId>;
export type CandidateId = Id | WriteInId;
export const CandidateIdSchema: z.ZodSchema<CandidateId> = z.union([
  IdSchema,
  WriteInIdSchema,
]);
export interface Candidate {
  readonly id: CandidateId;
  readonly name: string;
  readonly designation?: string;
  readonly partyIds?: readonly PartyId[];
  readonly isWriteIn?: boolean;
  readonly writeInIndex?: number;
  // Structured name properties are supported only in VxHub.
  readonly firstName?: string;
  readonly middleName?: string;
  readonly lastName?: string;
}
export const CandidateSchema: z.ZodSchema<Candidate> = z
  .object({
    id: CandidateIdSchema,
    name: z.string().min(1),
    designation: z
      .string()
      .transform((s) => s.trim() || undefined)
      .optional(),
    partyIds: z.array(PartyIdSchema).optional(),
    isWriteIn: z.boolean().optional(),
    writeInIndex: z.number().int().nonnegative().optional(),
    firstName: z
      .string()
      .transform((s) => s.trim() || undefined)
      .optional(),
    middleName: z
      .string()
      .transform((s) => s.trim() || undefined)
      .optional(),
    lastName: z
      .string()
      .transform((s) => s.trim() || undefined)
      .optional(),
  })
  .refine(
    ({ id, isWriteIn }) => !!isWriteIn === id.startsWith('write-in'),
    `Non-write-in candidate IDs must not start with 'write-in'`
  );

export interface WriteInCandidate {
  readonly id: WriteInId;
  readonly name: string;
  readonly isWriteIn: true;
  readonly writeInIndex?: number;
  readonly partyIds?: readonly PartyId[];
}

export type OptionalCandidate = Optional<Candidate>;

// Contests
export type ContestId = Id;
export const ContestIdSchema: z.ZodSchema<ContestId> = IdSchema;

export interface ContestBase {
  readonly id: ContestId;
  readonly districtId: DistrictId;
  readonly title: string;
}

export const ContestBaseSchema = z.object({
  id: ContestIdSchema,
  districtId: DistrictIdSchema,
  title: z.string().nonempty(),
});
export interface CandidateContest extends ContestBase {
  readonly type: 'candidate';
  readonly seats: number;
  readonly candidates: readonly Candidate[];
  readonly allowWriteIns: boolean;
  readonly partyId?: PartyId;
  readonly termDescription?: string;
}
export const CandidateContestSchema: z.ZodSchema<CandidateContest> =
  ContestBaseSchema.extend({
    type: z.literal('candidate'),
    seats: z.number().int().positive(),
    candidates: z.array(CandidateSchema),
    allowWriteIns: z.boolean(),
    partyId: PartyIdSchema.optional(),
    termDescription: z.string().nonempty().optional(),
  }).check((ctx) => {
    const contest = ctx.value;
    for (const [index, id] of findDuplicateIds(contest.candidates)) {
      ctx.issues.push({
        code: 'custom',
        path: ['candidates', index, 'id'],
        message: `Duplicate candidate '${id}' found.`,
        input: contest,
      });
    }

    if (!contest.allowWriteIns && contest.candidates.length === 0) {
      ctx.issues.push({
        code: 'custom',
        path: ['candidates'],
        message: 'Contest must have at least one candidate or allow write-ins.',
        input: contest,
      });
    }

    for (const [index, candidate] of contest.candidates.entries()) {
      if (candidate.isWriteIn) {
        ctx.issues.push({
          code: 'custom',
          path: ['candidates', index, 'isWriteIn'],
          message: `Contest '${contest.id}' lists write-in candidate '${candidate.id}'. Write-ins must be enabled with allowWriteIns instead.`,
          input: contest,
        });
      }
    }
  });

export interface YesNoOption {
  readonly id: Id;
  readonly label: string;
}
export const YesNoOptionSchema: z.ZodSchema<YesNoOption> = z.object({
  id: IdSchema,
  label: z.string().nonempty(),
});

export interface YesNoContest extends ContestBase {
  readonly type: 'yesno';
  readonly description: string;
  /**
   * Ordered list of options (at least two). The first option is conventionally
   * "yes" and the second "no";
   */
  readonly options: readonly [YesNoOption, YesNoOption, ...YesNoOption[]];
}
export const YesNoContestSchema: z.ZodSchema<YesNoContest> =
  ContestBaseSchema.extend({
    type: z.literal('yesno'),
    description: z.string().nonempty(),
    options: z.array(YesNoOptionSchema).min(2) as unknown as z.ZodType<
      readonly [YesNoOption, YesNoOption, ...YesNoOption[]]
    >,
  });

export interface StraightPartyContest extends ContestBase {
  readonly type: 'straight-party';
  readonly optionIds: readonly PartyId[];
}
export const StraightPartyContestSchema: z.ZodSchema<StraightPartyContest> =
  ContestBaseSchema.extend({
    type: z.literal('straight-party'),
    optionIds: z.array(PartyIdSchema).nonempty(),
  });

/**
 * This can be placed wherever type narrowing is required, and also marks all
 * outstanding straight-party contest cases.
 */
// @coverage-defer
export function straightPartyNotYetImplemented(): never {
  throw new Error('Straight party contests are not yet implemented');
}

export type Contest = CandidateContest | YesNoContest | StraightPartyContest;
export const ContestSchema: z.ZodSchema<Contest> = z.union([
  CandidateContestSchema,
  YesNoContestSchema,
  StraightPartyContestSchema,
]);

export const ContestsSchema = z.array(ContestSchema).check((ctx) => {
  const contests = ctx.value;
  for (const [index, id] of findDuplicateIds(contests)) {
    ctx.issues.push({
      code: 'custom',
      path: [index, 'id'],
      message: `Duplicate contest '${id}' found.`,
      input: contests,
    });
  }
  for (const [index, id] of findDuplicateIds(
    contests.flatMap((c) => (c.type === 'yesno' ? c.options : []))
  )) {
    ctx.issues.push({
      code: 'custom',
      path: [index, 'options', 'id'],
      message: `Duplicate yes/no contest option '${id}' found.`,
      input: contests,
    });
  }
  const contestIdByCandidateId = new Map<CandidateId, ContestId>();
  for (const [contestIndex, contest] of contests.entries()) {
    if (contest.type !== 'candidate') continue;
    for (const [candidateIndex, candidate] of contest.candidates.entries()) {
      const otherContestId = contestIdByCandidateId.get(candidate.id);
      if (otherContestId === undefined) {
        contestIdByCandidateId.set(candidate.id, contest.id);
      } else if (otherContestId !== contest.id) {
        ctx.issues.push({
          code: 'custom',
          path: [contestIndex, 'candidates', candidateIndex, 'id'],
          message: `Candidate '${candidate.id}' in contest '${contest.id}' is also in contest '${otherContestId}'. Candidate IDs must be unique across contests.`,
          input: contests,
        });
      }
    }
  }
});

// Election
export type ElectionId = string;
export const ElectionIdSchema: z.ZodSchema<ElectionId> = IdSchema;

export type PrecinctId = Id;
export const PrecinctIdSchema: z.ZodSchema<PrecinctId> = IdSchema;

export interface NhPrecinctSplitOptions {
  electionTitleOverride?: string;
  electionSealOverride?: string;
  clerkSignatureImage?: string; // This is also an override.
  clerkSignatureCaption?: string; // This is also an override.
}

export interface PrecinctWithoutSplits {
  districtIds: readonly DistrictId[];
  id: PrecinctId;
  name: string;
}
export interface PrecinctWithSplits {
  id: PrecinctId;
  name: string;
  splits: readonly PrecinctSplit[];
}

export type PrecinctSplitId = Id;

interface PrecinctSplitBase {
  id: PrecinctSplitId;
  districtIds: readonly DistrictId[];
  name: string;
}
export type PrecinctSplit = PrecinctSplitBase & NhPrecinctSplitOptions;

export type Precinct = PrecinctWithoutSplits | PrecinctWithSplits;

export function hasSplits(precinct: Precinct): precinct is PrecinctWithSplits {
  return 'splits' in precinct && precinct.splits !== undefined;
}

export type PrecinctOrSplit =
  | { precinct: PrecinctWithoutSplits; split?: never }
  | { precinct: PrecinctWithSplits; split: PrecinctSplit };

export interface PrecinctOrSplitId {
  precinctId: PrecinctId;
  splitId?: Id;
}

const PrecinctWithoutSplitsSchema: z.ZodSchema<PrecinctWithoutSplits> =
  z.object({
    districtIds: z.array(DistrictIdSchema),
    id: PrecinctIdSchema,
    name: z.string().min(1),
  });

const NhPrecinctSplitOptionsSchema = z.object({
  electionTitleOverride: z.string().optional(),
  electionSealOverride: z.string().optional(),
  clerkSignatureImage: z.string().optional(),
  clerkSignatureCaption: z.string().optional(),
});

const PrecinctSplitBaseSchema = z.object({
  districtIds: z.array(DistrictIdSchema),
  id: IdSchema,
  name: z.string().min(1),
});

const PrecinctSplitSchema: z.ZodSchema<PrecinctSplit> =
  PrecinctSplitBaseSchema.merge(NhPrecinctSplitOptionsSchema);

const PrecinctWithSplitsSchema: z.ZodSchema<PrecinctWithSplits> = z.object({
  id: PrecinctIdSchema,
  name: z.string().min(1),
  splits: z.array(PrecinctSplitSchema),
});

export const PrecinctSchema: z.ZodSchema<Precinct> = z.union([
  PrecinctWithoutSplitsSchema,
  PrecinctWithSplitsSchema,
]);
export const PrecinctsSchema = z
  .array(PrecinctSchema)
  .nonempty()
  .check((ctx) => {
    const precincts = ctx.value;
    for (const [index, id] of findDuplicateIds(precincts)) {
      ctx.issues.push({
        code: 'custom',
        path: [index, 'id'],
        message: `Duplicate precinct '${id}' found.`,
        input: precincts,
      });
    }
    const precinctIdBySplitId = new Map<PrecinctSplitId, PrecinctId>();
    for (const [precinctIndex, precinct] of precincts.entries()) {
      if (!hasSplits(precinct)) continue;
      for (const [splitIndex, split] of precinct.splits.entries()) {
        const otherPrecinctId = precinctIdBySplitId.get(split.id);
        if (otherPrecinctId === undefined) {
          precinctIdBySplitId.set(split.id, precinct.id);
        } else {
          ctx.issues.push({
            code: 'custom',
            path: [precinctIndex, 'splits', splitIndex, 'id'],
            message:
              otherPrecinctId === precinct.id
                ? `Duplicate split '${split.id}' found in precinct '${precinct.id}'.`
                : `Split '${split.id}' in precinct '${precinct.id}' is also in precinct '${otherPrecinctId}'. Split IDs must be unique across precincts.`,
            input: precincts,
          });
        }
      }
    }
  });

// Represents a bubble option that should be displayed for selection on a ballot.
export interface OrderedCandidateOption {
  id: CandidateId;
  partyIds?: readonly PartyId[];
}

export const OrderedCandidateOptionSchema: z.ZodSchema<OrderedCandidateOption> =
  z.object({
    id: CandidateIdSchema,
    partyIds: z.array(PartyIdSchema).optional(),
  });

export type BallotStyleId = string;
export const BallotStyleIdSchema = IdSchema;

export interface BallotStyle {
  readonly id: BallotStyleId;
  readonly groupId: BallotStyleGroupId;
  readonly precincts: readonly PrecinctId[];
  readonly districts: readonly DistrictId[];
  readonly partyId?: PartyId;
  readonly languages: readonly string[];
  /**
   * @deprecated Candidate orderings will be exported in a separate
   * election package file and imported into a dedicated DB table (see
   * `libs/backend:CandidateOrderingsStore`). Safe to use with test fixtures
   * for now.
   */
  readonly orderedCandidatesByContest?: CandidateOrderings;
  /**
   * The grid positions (bubble centers and bounding boxes) of every contest and
   * option on this ballot style's HMPB, organized by sheet. Absent for ballot
   * styles that have not been laid out (e.g. BMD-only or draft elections).
   *
   * @deprecated Ballot positions are moving to a separate DB table/election
   * package file. See `libs/backend:BallotPositionsStore`.
   */
  readonly ballotPositions?: readonly SheetPositions[];
}

export type BallotStyleGroupId = string;
export const BallotStyleGroupIdSchema = IdSchema;
export interface BallotStyleGroup {
  readonly id: BallotStyleGroupId;
  readonly defaultLanguageBallotStyle: BallotStyle;
  readonly ballotStyles: readonly BallotStyle[];
  readonly precincts: readonly PrecinctId[];
  readonly districts: readonly DistrictId[];
  readonly orderedCandidatesByContest?: CandidateOrderings;
  readonly partyId?: PartyId;
}

export type CandidateOrderings = Record<ContestId, OrderedCandidateOption[]>;
export const CandidateOrderingsSchema: z.ZodSchema<CandidateOrderings> =
  z.record(z.string(), z.array(OrderedCandidateOptionSchema));

export type OptionalCandidateOrderings = CandidateOrderings | null | undefined;

export const NO_CANDIDATE_ORDERINGS: OptionalCandidateOrderings = null;

export type GetCandidateOrderingsFn = (
  ballotStyle: BallotStyle
) => OptionalCandidateOrderings;

export type OptionalBallotPositions =
  | readonly SheetPositions[]
  | null
  | undefined;

export type GetBallotPositionsFn = (
  ballotStyle: BallotStyle
) => OptionalBallotPositions;

/**
 * A measurement in timing-mark grid units (relative to the timing mark grid,
 * where 1 unit is the distance between adjacent timing marks).
 */
export type GridUnit = number;

/** A point in timing-mark grid coordinates. */
export interface GridPoint {
  readonly row: GridUnit;
  readonly column: GridUnit;
}
export const GridPointSchema: z.ZodSchema<GridPoint> = z.object({
  row: z.number(),
  column: z.number(),
});

/** A rectangle in timing-mark grid coordinates. */
export interface GridRect {
  readonly row: GridUnit;
  readonly column: GridUnit;
  readonly width: GridUnit;
  readonly height: GridUnit;
}
export const GridRectSchema: z.ZodSchema<GridRect> = z.object({
  row: z.number(),
  column: z.number(),
  width: z.number().nonnegative(),
  height: z.number().nonnegative(),
});

export interface OptionPosition {
  readonly type: 'option';
  /** Center of the bubble (target mark) for this option, in grid coordinates. */
  readonly bubbleCenter: GridPoint;
  /**
   * Bounding box of this option (in grid coordinates), used to crop/highlight
   * the option in the adjudication UI.
   */
  readonly bounds: GridRect;
  /**
   * Identifying information for the specific option this position represents.
   * For candidate options this maps to an OrderedCandidateOption; a
   * multi-endorsed candidate may have multiple positions for the same option id
   * but different parties.
   */
  readonly optionId: Id;
  readonly partyIds?: readonly PartyId[];
}
export const OptionPositionSchema: z.ZodSchema<OptionPosition> = z.object({
  type: z.literal('option'),
  bubbleCenter: GridPointSchema,
  bounds: GridRectSchema,
  optionId: IdSchema,
  partyIds: z.array(PartyIdSchema).optional(),
});

export interface WriteInPosition {
  readonly type: 'write-in';
  /** Center of the bubble (target mark) for this option, in grid coordinates. */
  readonly bubbleCenter: GridPoint;
  /** Bounding box of this option (in grid coordinates). */
  readonly bounds: GridRect;
  readonly writeInIndex: number;
  /**
   * The grid coordinates of the area of the ballot where the voter is expected
   * to write the write-in candidate name. We use this to detect unmarked
   * write-ins (when the voter wrote in a candidate name but didn't fill in the
   * bubble).
   */
  readonly writeInArea: GridRect;
}
export const WriteInPositionSchema: z.ZodSchema<WriteInPosition> = z.object({
  type: z.literal('write-in'),
  bubbleCenter: GridPointSchema,
  bounds: GridRectSchema,
  writeInIndex: z.number().int().nonnegative(),
  writeInArea: GridRectSchema,
});

export type ContestOptionPosition = OptionPosition | WriteInPosition;
export const ContestOptionPositionSchema: z.ZodSchema<ContestOptionPosition> =
  z.union([OptionPositionSchema, WriteInPositionSchema]);

export interface ContestPosition {
  readonly contestId: ContestId;
  /** Bounding box of the whole contest (in grid coordinates). */
  readonly bounds: GridRect;
  readonly options: readonly ContestOptionPosition[];
}
export const ContestPositionSchema: z.ZodSchema<ContestPosition> = z.object({
  contestId: ContestIdSchema,
  bounds: GridRectSchema,
  options: z.array(ContestOptionPositionSchema),
});

/**
 * The contest positions for a single sheet, as a `[front, back]` tuple.
 *
 * Mirrors `SheetOf<ContestPosition[]>`; inlined as a tuple to avoid a circular
 * import with hmpb.ts (which imports from this module).
 */
export type SheetPositions = readonly [
  front: readonly ContestPosition[],
  back: readonly ContestPosition[],
];
export const SheetPositionsSchema: z.ZodSchema<SheetPositions> = z.tuple([
  z.array(ContestPositionSchema),
  z.array(ContestPositionSchema),
]);

export interface BallotPositions {
  ballotStyleId: BallotStyleId;
  /**
   * The grid positions (bubble centers and bounding boxes) of every contest and
   * option on this ballot style's HMPB, organized by sheet. Absent for ballot
   * styles that have not been laid out (e.g. BMD-only or draft elections).
   */
  positions: readonly SheetPositions[];
}
export const BallotPositionsSchema: z.ZodSchema<BallotPositions> = z.object({
  ballotStyleId: IdSchema,
  positions: z.array(SheetPositionsSchema),
});

export interface BallotCandidateOrderings {
  ballotStyleGroupId: BallotStyleGroupId;
  orderings: CandidateOrderings;
}
export const BallotCandidateOrderingsSchema: z.ZodSchema<BallotCandidateOrderings> =
  z.object({
    ballotStyleGroupId: IdSchema,
    orderings: CandidateOrderingsSchema,
  });

// GridPosition is the ballot interpreter's per-mark output type: it tags a
// scored bubble with the contest/option it represents and where the bubble sits
// on the timing-mark grid. It is NOT part of the election definition (ballot
// geometry now lives in `ballotPositions` above); it only describes interpreted
// marks, so it is kept here as the shared contract between the interpreter and
// its TypeScript consumers.
export interface GridPositionOption {
  readonly type: 'option';
  readonly sheetNumber: number;
  readonly side: 'front' | 'back';
  /** X coordinate of the bubble center, relative to the timing mark grid. */
  readonly column: number;
  /** Y coordinate of the bubble center, relative to the timing mark grid. */
  readonly row: number;
  readonly contestId: ContestId;
  readonly optionId: Id;
  readonly partyIds?: readonly PartyId[];
}

export interface GridPositionWriteIn {
  readonly type: 'write-in';
  readonly sheetNumber: number;
  readonly side: 'front' | 'back';
  /** X coordinate of the bubble center, relative to the timing mark grid. */
  readonly column: number;
  /** Y coordinate of the bubble center, relative to the timing mark grid. */
  readonly row: number;
  readonly contestId: ContestId;
  readonly writeInIndex: number;
  /** Grid coordinates of the write-in area, used to detect unmarked write-ins. */
  readonly writeInArea: Rect;
}

export type GridPosition = GridPositionOption | GridPositionWriteIn;

// Declared without an explicit `z.ZodSchema<BallotStyle>` annotation (using
// `satisfies` instead) so the inferred `ZodObject` type stays available for
// `.extend()` — software_versions.ts derives a v4.0 variant from it.
export const BallotStyleSchema = z.object({
  id: BallotStyleIdSchema,
  groupId: BallotStyleGroupIdSchema,
  precincts: z.array(PrecinctIdSchema),
  districts: z.array(DistrictIdSchema),
  partyId: PartyIdSchema.optional(),
  languages: z.array(z.string()),
  orderedCandidatesByContest: CandidateOrderingsSchema.optional(),
  ballotPositions: z.array(SheetPositionsSchema).optional(),
}) satisfies z.ZodType<BallotStyle>;
export const BallotStylesSchema = z
  .array(BallotStyleSchema)
  .nonempty()
  .check((ctx) => {
    const ballotStyles = ctx.value;
    for (const [index, id] of findDuplicateIds(ballotStyles)) {
      ctx.issues.push({
        code: 'custom',
        path: [index, 'id'],
        message: `Duplicate ballot style '${id}' found.`,
        input: ballotStyles,
      });
    }
  });

export type JurisdictionId = Id;
export interface Jurisdiction {
  readonly id: JurisdictionId;
  readonly name: string;
}
export const JurisdictionSchema: z.ZodSchema<Jurisdiction> = z.object({
  id: IdSchema,
  name: z.string().nonempty(),
});

export const HmpbBallotPaperSize = {
  Letter: 'letter',
  Legal: 'legal',
  Custom17: 'custom-8.5x17',
  Custom18: 'custom-8.5x18',
  Custom19: 'custom-8.5x19',
  Custom20: 'custom-8.5x20',
  Custom22: 'custom-8.5x22',
} as const;
export type HmpbBallotPaperSize = EnumValues<typeof HmpbBallotPaperSize>;
export const HmpbBallotPaperSizeSchema = z.enum(HmpbBallotPaperSize);

export const BmdBallotPaperSize = {
  Vsap150Thermal: 'vsap-150-thermal',
} as const;
export type BmdBallotPaperSize = EnumValues<typeof BmdBallotPaperSize>;

export type BallotPaperSize = HmpbBallotPaperSize | BmdBallotPaperSize;

export interface BallotLayout {
  paperSize: HmpbBallotPaperSize;
  metadataEncoding: 'qr-code';
}
export const BallotLayoutSchema: z.ZodSchema<BallotLayout> = z.object({
  paperSize: HmpbBallotPaperSizeSchema,
  metadataEncoding: z.enum(['qr-code']),
});

/** Hand-marked paper & adjudication */
export const AdjudicationReason = {
  MarginalMark: 'MarginalMark',
  Overvote: 'Overvote',
  Undervote: 'Undervote',
  BlankBallot: 'BlankBallot',
  UnmarkedWriteIn: 'UnmarkedWriteIn',
  CrossoverVoting: 'CrossoverVoting',
} as const;
/** Hand-marked paper & adjudication */
export type AdjudicationReason = EnumValues<typeof AdjudicationReason>;
export const AdjudicationReasonSchema = z.enum(AdjudicationReason);
export interface Signature {
  image: string;
  caption: string;
}

export const SignatureSchema: z.ZodSchema<Signature> = z.object({
  image: z.string(),
  caption: z.string(),
});

export interface PollingPlace {
  id: Id;
  name: string;
  precincts: Record<PrecinctId, PollingPlacePrecinct>;
  type: PollingPlaceType;
}

/**
 * - `whole`: The polling place covers the whole precinct, including any and
 *   all splits.
 * - `partial`: The polling places only covers the specified splits.
 */
export type PollingPlacePrecinct =
  | { type: 'whole' }
  | { type: 'partial'; splitIds: string[] };

export type PollingPlaceType = (typeof POLLING_PLACE_TYPES)[number];

const POLLING_PLACE_TYPES = [
  'absentee',
  'early_voting',
  'election_day',
] as const;

export const PollingPlacePrecinctSchema: z.ZodSchema<PollingPlacePrecinct> =
  z.union([
    z.object({
      type: z.literal('whole'),
    }),
    z.object({
      type: z.literal('partial'),
      splitIds: z.array(z.string()),
    }),
  ]);

export const PollingPlaceSchema: z.ZodSchema<PollingPlace> = z.object({
  id: IdSchema,
  name: z.string(),
  precincts: z.record(z.string(), PollingPlacePrecinctSchema),
  type: z.enum(POLLING_PLACE_TYPES),
});

export const PollingPlacesSchema = z
  .array(PollingPlaceSchema)
  .nonempty()
  .check((ctx) => {
    const places = ctx.value;
    for (const [index, id] of findDuplicateIds(places)) {
      ctx.issues.push({
        code: 'custom',
        path: [index, 'id'],
        message: `Duplicate polling place '${id}' found.`,
        input: places,
      });
    }
  });

export const ELECTION_TYPES = ['general', 'primary'] as const;
export type ElectionType = (typeof ELECTION_TYPES)[number];
export const ElectionTypeSchema: z.ZodSchema<ElectionType> =
  z.enum(ELECTION_TYPES);

export const PRIMARY_ELECTION_TYPES = ['closed', 'combined'] as const;
export const PrimaryElectionTypeSchema = z.enum(PRIMARY_ELECTION_TYPES);
export type PrimaryElectionType = z.infer<typeof PrimaryElectionTypeSchema>;

export interface Election {
  readonly ballotLayout: BallotLayout;
  readonly ballotStrings: UiStringsPackage;
  readonly ballotStyles: readonly BallotStyle[];
  readonly contests: readonly Contest[];
  readonly jurisdiction: Jurisdiction;
  readonly date: DateWithoutTime;
  readonly districts: readonly District[];
  readonly id: ElectionId;
  readonly parties: Parties;
  readonly pollingPlaces: readonly PollingPlace[];
  readonly precincts: readonly Precinct[];
  readonly primaryType?: PrimaryElectionType;
  readonly seal: string;
  readonly signature?: Signature;
  readonly state: string;
  readonly title: string;
  readonly type: ElectionType;
  readonly additionalHashInput?: Record<string, unknown>;
}
export const ElectionSchema = z
  .object({
    ballotLayout: BallotLayoutSchema,
    ballotStrings: UiStringsPackageSchema,
    ballotStyles: BallotStylesSchema,
    contests: ContestsSchema,
    jurisdiction: JurisdictionSchema,
    date: DateWithoutTimeSchema,
    districts: DistrictsSchema,
    id: ElectionIdSchema,
    parties: PartiesSchema,
    pollingPlaces: PollingPlacesSchema,
    precincts: PrecinctsSchema,
    primaryType: PrimaryElectionTypeSchema.optional(),
    seal: z.string(),
    signature: SignatureSchema.optional(),
    state: z.string().nonempty(),
    title: z.string().nonempty(),
    type: ElectionTypeSchema,
    additionalHashInput: z.record(z.string(), z.any()).optional(),
  })
  .check((ctx) => {
    const election = ctx.value;
    const definedDistrictIds = new Set(election.districts.map((d) => d.id));
    const definedPartyIds = new Set(election.parties.map((p) => p.id));
    const precinctsById = new Map(election.precincts.map((p) => [p.id, p]));
    const contestsById = new Map(election.contests.map((c) => [c.id, c]));
    for (const [contestIndex, contest] of election.contests.entries()) {
      if (!definedDistrictIds.has(contest.districtId)) {
        ctx.issues.push({
          code: 'custom',
          path: ['contests', contestIndex, 'districtId'],
          message: `Contest '${contest.id}' has district '${
            contest.districtId
          }', but no such district is defined. Districts defined: [${election.districts
            .map((d) => d.id)
            .join(', ')}].`,
          input: election,
        });
      }
    }

    for (const [precinctIndex, precinct] of election.precincts.entries()) {
      const precinctOrSplits = hasSplits(precinct)
        ? precinct.splits.map((split, splitIndex) => ({
            label: `Split '${split.id}' of precinct '${precinct.id}'`,
            path: ['precincts', precinctIndex, 'splits', splitIndex],
            districtIds: split.districtIds,
          }))
        : [
            {
              label: `Precinct '${precinct.id}'`,
              path: ['precincts', precinctIndex],
              districtIds: precinct.districtIds,
            },
          ];
      for (const { label, path, districtIds } of precinctOrSplits) {
        for (const [districtIndex, districtId] of districtIds.entries()) {
          if (!definedDistrictIds.has(districtId)) {
            ctx.issues.push({
              code: 'custom',
              path: [...path, 'districtIds', districtIndex],
              message: `${label} has district '${districtId}', but no such district is defined.`,
              input: election,
            });
          }
        }
      }
    }

    let numPartisanBallotStyles = 0;

    for (const [
      ballotStyleIndex,
      { id, districts, partyId, precincts },
    ] of election.ballotStyles.entries()) {
      if (partyId) numPartisanBallotStyles += 1;

      for (const [districtIndex, districtId] of districts.entries()) {
        if (!definedDistrictIds.has(districtId)) {
          ctx.issues.push({
            code: 'custom',
            path: [
              'ballotStyles',
              ballotStyleIndex,
              'districts',
              districtIndex,
            ],
            message: `Ballot style '${id}' has district '${districtId}', but no such district is defined. Districts defined: [${election.districts
              .map((d) => d.id)
              .join(', ')}].`,
            input: election,
          });
        }
      }

      const sortedDistricts = [...districts].sort();
      for (const [precinctIndex, precinctId] of precincts.entries()) {
        const precinct = precinctsById.get(precinctId);
        if (!precinct) {
          ctx.issues.push({
            code: 'custom',
            path: [
              'ballotStyles',
              ballotStyleIndex,
              'precincts',
              precinctIndex,
            ],
            message: `Ballot style '${id}' has precinct '${precinctId}', but no such precinct is defined. Precincts defined: [${election.precincts
              .map((p) => p.id)
              .join(', ')}].`,
            input: election,
          });
          continue;
        }

        // A ballot style's districts must exactly match the districts of each
        // precinct it is assigned to (or, for a precinct with splits, one of
        // its splits).
        const precinctOrSplitDistricts = hasSplits(precinct)
          ? precinct.splits.map((split) => split.districtIds)
          : [precinct.districtIds];
        const matchesPrecinctOrSplit = precinctOrSplitDistricts.some(
          (districtIds) => deepEqual([...districtIds].sort(), sortedDistricts)
        );
        if (!matchesPrecinctOrSplit) {
          ctx.issues.push({
            code: 'custom',
            path: [
              'ballotStyles',
              ballotStyleIndex,
              'precincts',
              precinctIndex,
            ],
            message: `Ballot style '${id}' districts do not match the districts of ${
              hasSplits(precinct) ? 'any split of ' : ''
            }precinct '${precinctId}'.`,
            input: election,
          });
        }
      }
    }

    for (const [placeIndex, place] of election.pollingPlaces.entries()) {
      for (const [precinctId, member] of Object.entries(place.precincts)) {
        const path = ['pollingPlaces', placeIndex, 'precincts', precinctId];
        const precinct = precinctsById.get(precinctId);
        if (!precinct) {
          ctx.issues.push({
            code: 'custom',
            path,
            message: `Polling place '${place.id}' has precinct '${precinctId}', but no such precinct is defined.`,
            input: election,
          });
          continue;
        }

        if (member.type !== 'partial') continue;

        if (!hasSplits(precinct)) {
          ctx.issues.push({
            code: 'custom',
            path,
            message: `Polling place '${place.id}' partially covers precinct '${precinctId}', but the precinct has no splits.`,
            input: election,
          });
          continue;
        }

        const splitIds = new Set(precinct.splits.map((s) => s.id));
        for (const [splitIndex, splitId] of member.splitIds.entries()) {
          if (!splitIds.has(splitId)) {
            ctx.issues.push({
              code: 'custom',
              path: [...path, 'splitIds', splitIndex],
              message: `Polling place '${place.id}' has split '${splitId}' of precinct '${precinctId}', but no such split is defined.`,
              input: election,
            });
          }
        }
      }
    }

    for (const [index, bs] of election.ballotStyles.entries()) {
      if (!bs.orderedCandidatesByContest) continue;

      const candidateOrderingErrors = validateCandidateOrderings({
        contestsById,
        orderings: bs.orderedCandidatesByContest,
      });

      for (const error of candidateOrderingErrors) {
        const path: PropertyKey[] = [
          'ballotStyles',
          index,
          'orderedCandidatesByContest',
          error.contestId,
        ];
        if (error.candidateId) path.push(error.candidateId);

        ctx.issues.push({
          code: 'custom',
          input: election,
          message: error.message,
          path,
        });
      }
    }

    for (const [contestIndex, contest] of election.contests.entries()) {
      if (contest.type === 'candidate') {
        if (contest.partyId && !definedPartyIds.has(contest.partyId)) {
          ctx.issues.push({
            code: 'custom',
            path: ['contests', contestIndex, 'partyId'],
            message: `Contest '${contest.id}' has party '${
              contest.partyId
            }', but no such party is defined. Parties defined: [${election.parties
              .map(({ id }) => id)
              .join(', ')}].`,
            input: election,
          });
        }

        for (const [
          candidateIndex,
          candidate,
        ] of contest.candidates.entries()) {
          const seenParties: string[] = [];

          for (const [i, partyId] of (candidate.partyIds ?? []).entries()) {
            if (!definedPartyIds.has(partyId)) {
              ctx.issues.push({
                code: 'custom',
                path: [
                  'contests',
                  contestIndex,
                  'candidates',
                  candidateIndex,
                  'partyIds',
                  i,
                ],
                message: `Candidate '${candidate.id}' in contest '${
                  contest.id
                }' has party '${partyId}', but no such party is defined. Parties defined: [${election.parties
                  .map(({ id }) => id)
                  .join(', ')}].`,
                input: election,
              });
            }

            if (seenParties.includes(partyId)) {
              ctx.issues.push({
                code: 'custom',
                path: [
                  'contests',
                  contestIndex,
                  'candidates',
                  candidateIndex,
                  'partyIds',
                  i,
                ],
                message: `Candidate party '${partyId}' is repeated.`,
                input: election,
              });
            }
            seenParties.push(partyId);
          }
        }
      } else if (contest.type === 'straight-party') {
        for (const [optionIndex, partyId] of contest.optionIds.entries()) {
          if (!definedPartyIds.has(partyId)) {
            ctx.issues.push({
              code: 'custom',
              path: ['contests', contestIndex, 'optionIds', optionIndex],
              message: `Straight-party contest '${contest.id}' has party '${partyId}', but no such party is defined. Parties defined: [${election.parties
                .map(({ id }) => id)
                .join(', ')}].`,
              input: election,
            });
          }
        }
      }
    }

    if (election.type === 'general' && election.primaryType) {
      ctx.issues.push({
        code: 'custom',
        path: ['primaryType'],
        message: 'General elections must not have a primaryType.',
        input: election,
      });
    }

    const hasBallotStyleWithPartyId = numPartisanBallotStyles > 0;
    const hasBallotStyleWithoutPartyId =
      numPartisanBallotStyles < election.ballotStyles.length;

    if (election.type === 'general' && hasBallotStyleWithPartyId) {
      ctx.issues.push({
        code: 'custom',
        path: ['ballotStyles'],
        message: 'Partisan ballot style found in general election.',
        input: election,
      });
    }

    if (election.primaryType === 'combined' && hasBallotStyleWithPartyId) {
      ctx.issues.push({
        code: 'custom',
        path: ['ballotStyles'],
        message: 'Partisan ballot style found in combined ballot primary.',
        input: election,
      });
    }

    // Older primary elections with no `primaryType` field:
    if (election.type === 'primary' && !election.primaryType) {
      if (hasBallotStyleWithPartyId && hasBallotStyleWithoutPartyId) {
        ctx.issues.push({
          code: 'custom',
          path: ['ballotStyles'],
          message:
            'Primary election ballot styles must either all have a partyId (closed primary) or all omit partyId (combined ballot primary).',
          input: election,
        });
      }
    }
  }) satisfies z.ZodType<Election>;
export type OptionalElection = Optional<Election>;

/** {@link validateCandidateOrderings} error. */
export interface CandidateOrderingValidationError {
  readonly candidateId?: string;
  readonly contestId: string;
  readonly message: string;
}

/**
 * Validates candidate orderings for a ballot style against the corresponding
 * election contests.
 */
export function validateCandidateOrderings(p: {
  contestsById: ReadonlyMap<ContestId, Contest>;
  orderings: CandidateOrderings;
}): CandidateOrderingValidationError[] {
  const errors: CandidateOrderingValidationError[] = [];

  /* oxlint-disable @typescript-eslint/no-non-null-assertion */
  for (const contestId of Object.keys(p.orderings)) {
    const contest = p.contestsById.get(contestId);
    if (!contest) {
      errors.push({ contestId, message: 'No matching contest found.' });
      continue;
    }

    if (contest.type !== 'candidate') {
      errors.push({ contestId, message: 'Non-candidate contest ordering.' });
      continue;
    }

    const candidateInstanceCounts = contest.candidates.map(() => 0);
    const hasInstanceWithNoParty = contest.candidates.map(() => false);
    const aggregatePartyIds = contest.candidates.map((): PartyId[] => []);

    for (const o of p.orderings[contestId]!) {
      const i = contest.candidates.findIndex((c) => c.id === o.id);
      if (i < 0) {
        errors.push({
          candidateId: o.id,
          contestId,
          message: 'Ordered candidate not found in base contest.',
        });
        continue;
      }

      candidateInstanceCounts[i]! += 1;
      if (o.partyIds?.length) aggregatePartyIds[i]!.push(...o.partyIds);
      else hasInstanceWithNoParty[i] = true;
    }

    for (const [i, candidate] of contest.candidates.entries()) {
      if (candidateInstanceCounts[i] === 0) {
        errors.push({
          candidateId: candidate.id,
          contestId,
          message: 'Candidate missing in ballot style ordering.',
        });
        continue;
      }

      if (!partyIdsMatchCandidate(candidate, aggregatePartyIds[i]!)) {
        const expectedPartiesStr = (candidate.partyIds ?? []).join(', ');
        const partiesStr = aggregatePartyIds[i]!.join(', ');

        errors.push({
          candidateId: candidate.id,
          contestId,
          message: [
            `Ordered candidate has aggregate party IDs [${partiesStr}],`,
            `but candidate in contest has party IDs [${expectedPartiesStr}].`,
          ].join(' '),
        });
      }

      if (candidateInstanceCounts[i]! > 1 && hasInstanceWithNoParty[i]) {
        errors.push({
          candidateId: candidate.id,
          contestId,
          message: candidate.partyIds?.length
            ? 'Party ID missing for a cross-endorsed candidate instance.'
            : 'Duplicate ordered candidate instance.',
        });
      }
    }
  }
  /* oxlint-enable @typescript-eslint/no-non-null-assertion */

  return errors;
}

function partyIdsMatchCandidate(
  candidate: Candidate,
  ids: readonly PartyId[]
): boolean {
  const expected = candidate.partyIds ?? [];
  return (
    expected.length === ids.length &&
    expected.every((id) => ids.includes(id)) &&
    ids.every((id) => expected.includes(id))
  );
}

/**
 * @deprecated `Election` alone no longer describes a configuration: ballot
 * positions and candidate orderings may live outside it, and `ballotHash`
 * covers them too. Prefer accepting just the pieces an API needs.
 */
export interface ElectionDefinition {
  election: Election;
  /**
   * A hash of the election file as originally imported. This hash is encoded
   * on ballots and verified by tabulators to ensure that the ballots and the
   * tabulators have the same configuration, therefore preventing any
   * tabulation errors due to mismatched configurations.
   *
   * Note that the raw election file is hashed instead of the parsed
   * {@link election} object since canonicalizing the JSON in order to hash it
   * would be potentially insecure.
   */
  ballotHash: string;
}

/**
 * @deprecated See {@link ElectionDefinition}. Carries the exact `election.json`
 * bytes for code that writes election packages.
 */
export interface ElectionDefinitionWithData extends ElectionDefinition {
  electionData: Buffer;
}

export const ELECTION_SERIALIZATION_FORMATS = ['vxf', 'cdf'] as const;
export type ElectionSerializationFormat =
  (typeof ELECTION_SERIALIZATION_FORMATS)[number];
export const ElectionSerializationFormatSchema: z.ZodSchema<ElectionSerializationFormat> =
  z.enum(ELECTION_SERIALIZATION_FORMATS);

export const BallotType = {
  Precinct: 'precinct',
  Absentee: 'absentee',
  Provisional: 'provisional',
} as const;
export type BallotType = EnumValues<typeof BallotType>;
export const BallotTypeSchema = z.enum(BallotType);

// Updating this value is a breaking change.
export const BallotTypeMaximumValue = 2 ** 4 - 1;

export interface CandidateContestOption {
  type: CandidateContest['type'];
  id: CandidateId;
  contestId: CandidateContest['id'];
  isWriteIn: boolean;
  writeInIndex?: number;
}
export const CandidateContestOptionSchema: z.ZodSchema<CandidateContestOption> =
  z.object({
    type: z.literal('candidate'),
    id: CandidateIdSchema,
    contestId: ContestIdSchema,
    isWriteIn: z.boolean(),
    writeInIndex: z.number().nonnegative().optional(),
  });

export type YesNoContestOptionId = Id;
export const YesNoContestOptionIdSchema: z.ZodSchema<YesNoContestOptionId> =
  IdSchema;
export interface YesNoContestOption {
  type: YesNoContest['type'];
  id: YesNoContestOptionId;
  contestId: YesNoContest['id'];
}
export const YesNoContestOptionSchema: z.ZodSchema<YesNoContestOption> =
  z.object({
    type: z.literal('yesno'),
    id: YesNoContestOptionIdSchema,
    contestId: ContestIdSchema,
  });

export interface StraightPartyContestOption {
  type: StraightPartyContest['type'];
  id: PartyId;
  contestId: StraightPartyContest['id'];
}
export const StraightPartyContestOptionSchema: z.ZodSchema<StraightPartyContestOption> =
  z.object({
    type: z.literal('straight-party'),
    id: PartyIdSchema,
    contestId: ContestIdSchema,
  });

export type ContestOption =
  | CandidateContestOption
  | YesNoContestOption
  | StraightPartyContestOption;
export const ContestOptionSchema: z.ZodSchema<ContestOption> = z.union([
  CandidateContestOptionSchema,
  YesNoContestOptionSchema,
  StraightPartyContestOptionSchema,
]);

export type ContestOptionId = ContestOption['id'];
export const ContestOptionIdSchema: z.ZodSchema<ContestOptionId> = z.union([
  CandidateIdSchema,
  WriteInIdSchema,
  YesNoContestOptionIdSchema,
  PartyIdSchema,
]);

// Votes
export type CandidateVote = readonly Candidate[];
export const CandidateVoteSchema: z.ZodSchema<CandidateVote> =
  z.array(CandidateSchema);
export type YesNoVote = readonly YesNoContestOptionId[];
export const YesNoVoteSchema: z.ZodSchema<YesNoVote> = z.array(
  YesNoContestOptionIdSchema
);
export type StraightPartyVote = readonly PartyId[];
export const StraightPartyVoteSchema: z.ZodSchema<StraightPartyVote> =
  z.array(PartyIdSchema);

export type OptionalYesNoVote = Optional<YesNoVote>;
export type Vote = CandidateVote | YesNoVote | StraightPartyVote;
export const VoteSchema: z.ZodSchema<Vote> = z.union([
  CandidateVoteSchema,
  YesNoVoteSchema,
  StraightPartyVoteSchema,
]);
export type OptionalVote = Optional<Vote>;
export type VotesDict = Record<ContestId, Optional<Vote>>;
export const VotesDictSchema: z.ZodSchema<VotesDict> = z.record(
  z.string(),
  VoteSchema
);

export interface MarginalMarkAdjudicationReasonInfo {
  type: typeof AdjudicationReason.MarginalMark;
  contestId: ContestId;
  optionId: ContestOptionId;
}
export const MarginalMarkAdjudicationReasonInfoSchema: z.ZodSchema<MarginalMarkAdjudicationReasonInfo> =
  z.object({
    type: z.literal(AdjudicationReason.MarginalMark),
    contestId: ContestIdSchema,
    optionId: ContestOptionIdSchema,
  });

export interface OvervoteAdjudicationReasonInfo {
  type: typeof AdjudicationReason.Overvote;
  contestId: ContestId;
  optionIds: ReadonlyArray<ContestOption['id']>;
  expected: number;
}
export const OvervoteAdjudicationReasonInfoSchema: z.ZodSchema<OvervoteAdjudicationReasonInfo> =
  z.object({
    type: z.literal(AdjudicationReason.Overvote),
    contestId: ContestIdSchema,
    optionIds: z.array(ContestOptionIdSchema),
    expected: z.number(),
  });

export interface UndervoteAdjudicationReasonInfo {
  type: typeof AdjudicationReason.Undervote;
  contestId: ContestId;
  optionIds: ReadonlyArray<ContestOption['id']>;
  expected: number;
}
export const UndervoteAdjudicationReasonInfoSchema: z.ZodSchema<UndervoteAdjudicationReasonInfo> =
  z.object({
    type: z.literal(AdjudicationReason.Undervote),
    contestId: ContestIdSchema,
    optionIds: z.array(ContestOptionIdSchema),
    expected: z.number(),
  });

export interface BlankBallotAdjudicationReasonInfo {
  type: typeof AdjudicationReason.BlankBallot;
}
export const BlankBallotAdjudicationReasonInfoSchema: z.ZodSchema<BlankBallotAdjudicationReasonInfo> =
  z.object({
    type: z.literal(AdjudicationReason.BlankBallot),
  });

export interface CrossoverVotingAdjudicationReasonInfo {
  type: typeof AdjudicationReason.CrossoverVoting;
}
export const CrossoverVotingAdjudicationReasonInfoSchema: z.ZodSchema<CrossoverVotingAdjudicationReasonInfo> =
  z.object({
    type: z.literal(AdjudicationReason.CrossoverVoting),
  });

export type AdjudicationReasonInfo =
  | MarginalMarkAdjudicationReasonInfo
  | OvervoteAdjudicationReasonInfo
  | UndervoteAdjudicationReasonInfo
  | BlankBallotAdjudicationReasonInfo
  | CrossoverVotingAdjudicationReasonInfo;
export const AdjudicationReasonInfoSchema: z.ZodSchema<AdjudicationReasonInfo> =
  z.union([
    MarginalMarkAdjudicationReasonInfoSchema,
    OvervoteAdjudicationReasonInfoSchema,
    UndervoteAdjudicationReasonInfoSchema,
    BlankBallotAdjudicationReasonInfoSchema,
    CrossoverVotingAdjudicationReasonInfoSchema,
  ]);

export type BallotId = string;
export const BallotIdSchema = z
  .string()
  .nonempty()
  .refine(
    (ballotId) => !ballotId.startsWith('_'),
    'Ballot IDs must not start with an underscore'
  ) as unknown as z.ZodSchema<BallotId>;

export interface BallotMetadata {
  ballotHash: string; // a hexadecimal string
  precinctId: PrecinctId;
  ballotStyleId: BallotStyleId;
  isTestMode: boolean;
  ballotType: BallotType;
}
export const BallotMetadataSchema = z.object({
  ballotHash: Sha256Hash,
  precinctId: PrecinctIdSchema,
  ballotStyleId: BallotStyleIdSchema,
  isTestMode: z.boolean(),
  ballotType: BallotTypeSchema,
}) satisfies z.ZodType<BallotMetadata>;

export interface HmpbBallotPageMetadata extends BallotMetadata {
  pageNumber: number;
  /**
   * Only used when SystemSettings.precinctScanEnableBallotAuditIds feature is enabled.
   */
  ballotAuditId?: BallotId;
}
export const HmpbBallotPageMetadataSchema = BallotMetadataSchema.extend({
  pageNumber: z.number(),
  ballotAuditId: BallotIdSchema.optional(),
}) satisfies z.ZodType<HmpbBallotPageMetadata>;

/**
 * Metadata for a single page of a BMD summary ballot.
 * Used when VxMark prints ballots that span multiple pages.
 */
export interface SummaryBallotPageMetadata extends BallotMetadata {
  pageNumber: number;
  totalPages: number;
  /**
   * Required for multi-page BMD ballots to correlate pages during scanning.
   */
  ballotAuditId: BallotId;
  /**
   * IDs of contests whose votes are encoded on this page.
   */
  contestIds: ContestId[];
}
export const SummaryBallotPageMetadataSchema = BallotMetadataSchema.extend({
  pageNumber: z.number(),
  totalPages: z.number(),
  ballotAuditId: BallotIdSchema,
  contestIds: z.array(ContestIdSchema),
}) satisfies z.ZodType<SummaryBallotPageMetadata>;

export interface TargetShape {
  bounds: Rect;
  inner: Rect;
}
export const TargetShapeSchema: z.ZodSchema<TargetShape> = z.object({
  bounds: RectSchema,
  inner: RectSchema,
});

export interface BallotCandidateTargetMark {
  type: CandidateContest['type'];
  /** The area of the detected bubble. */
  bounds: Rect;
  contestId: ContestId;
  target: TargetShape;
  optionId: CandidateId | WriteInId;
  score: number;
  /**
   * How far away `bounds` was from where it was expected. Thus, the expected
   * bounds is `bounds - scoredOffset`.
   */
  scoredOffset: Offset;
}
export const BallotCandidateTargetMarkSchema: z.ZodSchema<BallotCandidateTargetMark> =
  z.object({
    type: z.literal('candidate'),
    bounds: RectSchema,
    contestId: ContestIdSchema,
    target: TargetShapeSchema,
    optionId: z.union([CandidateIdSchema, WriteInIdSchema]),
    score: z.number().min(0).max(1),
    scoredOffset: OffsetSchema,
  });

export interface BallotYesNoTargetMark {
  type: YesNoContest['type'];
  /** The area of the detected bubble. */
  bounds: Rect;
  contestId: ContestId;
  target: TargetShape;
  optionId: YesNoContestOptionId;
  score: number;
  /**
   * How far away `bounds` was from where it was expected. Thus, the expected
   * bounds is `bounds - scoredOffset`.
   */
  scoredOffset: Offset;
}
export const BallotYesNoTargetMarkSchema: z.ZodSchema<BallotYesNoTargetMark> =
  z.object({
    type: z.literal('yesno'),
    bounds: RectSchema,
    contestId: ContestIdSchema,
    target: TargetShapeSchema,
    optionId: YesNoContestOptionIdSchema,
    score: z.number(),
    scoredOffset: OffsetSchema,
  });

export interface BallotStraightPartyTargetMark {
  type: StraightPartyContest['type'];
  /** The area of the detected bubble. */
  bounds: Rect;
  contestId: ContestId;
  target: TargetShape;
  optionId: PartyId;
  score: number;
  /**
   * How far away `bounds` was from where it was expected. Thus, the expected
   * bounds is `bounds - scoredOffset`.
   */
  scoredOffset: Offset;
}
export const BallotStraightPartyTargetMarkSchema: z.ZodSchema<BallotStraightPartyTargetMark> =
  z.object({
    type: z.literal('straight-party'),
    bounds: RectSchema,
    contestId: ContestIdSchema,
    target: TargetShapeSchema,
    optionId: PartyIdSchema,
    score: z.number(),
    scoredOffset: OffsetSchema,
  });

export type BallotTargetMark =
  | BallotCandidateTargetMark
  | BallotYesNoTargetMark
  | BallotStraightPartyTargetMark;
export const BallotTargetMarkSchema: z.ZodSchema<BallotTargetMark> = z.union([
  BallotCandidateTargetMarkSchema,
  BallotYesNoTargetMarkSchema,
  BallotStraightPartyTargetMarkSchema,
]);

export type BallotMark = BallotTargetMark;
export const BallotMarkSchema: z.ZodSchema<BallotMark> = BallotTargetMarkSchema;

export interface MarkInfo {
  marks: BallotMark[];
  ballotSize: Size;
}
export const MarkInfoSchema: z.ZodSchema<MarkInfo> = z.object({
  marks: z.array(BallotMarkSchema),
  ballotSize: SizeSchema,
});

export interface AdjudicationInfo {
  requiresAdjudication: boolean;
  enabledReasons: readonly AdjudicationReason[];
  enabledReasonInfos: readonly AdjudicationReasonInfo[];
  ignoredReasonInfos: readonly AdjudicationReasonInfo[];
}
export const AdjudicationInfoSchema: z.ZodSchema<AdjudicationInfo> = z.object({
  requiresAdjudication: z.boolean(),
  enabledReasons: z.array(AdjudicationReasonSchema),
  enabledReasonInfos: z.array(AdjudicationReasonInfoSchema),
  ignoredReasonInfos: z.array(AdjudicationReasonInfoSchema),
});

export type Side = 'front' | 'back';

export interface BatchInfo {
  id: string;
  batchNumber: number;
  label: string;
  startedAt: Iso8601Timestamp;
  endedAt?: Iso8601Timestamp;
  error?: string;
  count: number;
  ballotCastingMode?: BallotCastingMode;
  pollingPlaceId: string;
  /**
   * When this batch's cast vote records were sent to a VxAdmin host over the
   * network. Only used on VxCentralScan.
   */
  sentToAdminAt?: Iso8601Timestamp;
  /**
   * Set when sending this batch to a VxAdmin host failed in a way that needs
   * operator attention. Only used on VxCentralScan.
   */
  sendToAdminError?: string;
  /**
   * Set while this batch's cast vote records are being sent to a VxAdmin
   * host, including while waiting to retry after a transient failure. Only
   * used on VxCentralScan.
   */
  isSendingToAdmin?: boolean;
  /**
   * When the VxAdmin host this batch was sent to reported no longer holding
   * its cast vote records, e.g. because they were removed on the host. Only
   * used on VxCentralScan.
   */
  removedFromAdminAt?: Iso8601Timestamp;
  /**
   * How many double-fed sheets the scanner sent to a separate tray without
   * counting them. Only used on VxCentralScan.
   */
  ejectedDoubleFeedCount?: number;
}

export const BallotCastingModeSchema = z.enum(['early_voting', 'election_day']);
export type BallotCastingMode = z.infer<typeof BallotCastingModeSchema>;

export const ScannerMachineTypeSchema = z.enum(['central', 'precinct']);
export type ScannerMachineType = z.infer<typeof ScannerMachineTypeSchema>;
