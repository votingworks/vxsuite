import { iter } from '@votingworks/basics';
import { z } from 'zod/v4';
import {
  hasSplits,
  type PartyId,
  type Precinct,
  type PrecinctId,
  type PrecinctOrSplit,
  type PrecinctSplitId,
} from './election.ts';

/**
 * Registered voter counts for a precinct with splits, keyed by split ID.
 * Only splits with a count set are included.
 */
export interface PrecinctWithSplitsRegisteredVoterCounts {
  splits: Record<PrecinctSplitId, number>;
}

/**
 * Registered voter counts for a single precinct
 *
 * For precincts without splits, the value is the total count as a number.
 * For precincts with splits, the value is a record mapping split IDs to counts.
 */
export type PrecinctRegisteredVoterCountEntry =
  | number
  | PrecinctWithSplitsRegisteredVoterCounts;

/**
 * Registered voter counts for all precincts in an election, keyed by
 * PrecinctId. Only precincts or splits with a count set are included.
 */
export type ElectionRegisteredVoterCounts = Record<
  PrecinctId,
  PrecinctRegisteredVoterCountEntry
>;

/**
 * Registered voter count for a precinct or split with an optional breakdown by
 * voter party affiliation. When present, the party and nonpartisan counts sum
 * to the total.
 */
export interface RegisteredVoterCount {
  readonly total: number;
  readonly byParty?: Record<PartyId, number>;
  readonly nonpartisan?: number;
}

/**
 * Registered voter counts, optionally broken out by party, for a precinct with
 * splits, keyed by split ID. Only splits with a count set are included.
 */
export interface PrecinctWithSplitsRegisteredVoterCountsByParty {
  splits: Record<PrecinctSplitId, RegisteredVoterCount>;
}

/**
 * Registered voter counts, optionally broken out by party, for a single
 * precinct: the precinct's count, or for precincts with splits, a record
 * mapping split IDs to counts.
 */
export type PrecinctRegisteredVoterCountByPartyEntry =
  | RegisteredVoterCount
  | PrecinctWithSplitsRegisteredVoterCountsByParty;

/**
 * Registered voter counts, optionally broken out by party, for all precincts
 * in an election, keyed by PrecinctId. Only precincts or splits with a count
 * set are included.
 */
export type ElectionRegisteredVoterCountsByParty = Record<
  PrecinctId,
  PrecinctRegisteredVoterCountByPartyEntry
>;

export function isPrecinctCount(
  entry: PrecinctRegisteredVoterCountByPartyEntry
): entry is RegisteredVoterCount {
  return !('splits' in entry);
}

export function isSplitCounts(
  entry: PrecinctRegisteredVoterCountByPartyEntry
): entry is PrecinctWithSplitsRegisteredVoterCountsByParty {
  return 'splits' in entry;
}

export interface PrecinctOrSplitRegisteredVoterCount {
  readonly precinctOrSplit: PrecinctOrSplit;
  readonly count?: RegisteredVoterCount;
}

/**
 * Flattens nested registered voter counts into a list
 * for easier iteration and so missing counts are visible.
 */
export function listRegisteredVoterCounts(
  precincts: readonly Precinct[],
  counts: ElectionRegisteredVoterCountsByParty
): PrecinctOrSplitRegisteredVoterCount[] {
  return precincts.flatMap(
    (precinct): PrecinctOrSplitRegisteredVoterCount[] => {
      const entry = counts[precinct.id];
      if (hasSplits(precinct)) {
        return precinct.splits.map((split) => ({
          precinctOrSplit: { precinct, split },
          count:
            entry !== undefined && isSplitCounts(entry)
              ? entry.splits[split.id]
              : undefined,
        }));
      }
      return [
        {
          precinctOrSplit: { precinct },
          count:
            entry !== undefined && isPrecinctCount(entry) ? entry : undefined,
        },
      ];
    }
  );
}

/**
 * Whether counts are set for some, but not all, precincts and splits, or
 * whether some, but not all, counts are broken out by party.
 */
export function hasPartialRegisteredVoterCounts(
  precincts: readonly Precinct[],
  counts: ElectionRegisteredVoterCountsByParty
): boolean {
  const allCounts = listRegisteredVoterCounts(precincts, counts).map(
    ({ count }) => count
  );
  const setCounts = allCounts.filter((count) => count !== undefined);
  const breakdownCount = setCounts.filter(
    (count) => count.byParty !== undefined
  ).length;

  const someMissingCount = setCounts.length < allCounts.length;
  const someMissingBreakdown =
    breakdownCount > 0 && breakdownCount < setCounts.length;

  return (setCounts.length > 0 && someMissingCount) || someMissingBreakdown;
}

export const PrecinctWithSplitsRegisteredVoterCountsSchema: z.ZodType<PrecinctWithSplitsRegisteredVoterCounts> =
  z.object({
    splits: z.record(z.string(), z.number().int().nonnegative()),
  });

export const PrecinctRegisteredVoterCountEntrySchema: z.ZodType<PrecinctRegisteredVoterCountEntry> =
  z.union([
    z.number().int().nonnegative(),
    PrecinctWithSplitsRegisteredVoterCountsSchema,
  ]);

export const ElectionRegisteredVoterCountsSchema: z.ZodType<ElectionRegisteredVoterCounts> =
  z.record(z.string(), PrecinctRegisteredVoterCountEntrySchema);

const CountSchema = z.number().int().nonnegative();

export const RegisteredVoterCountSchema: z.ZodType<RegisteredVoterCount> = z
  .object({
    total: CountSchema,
    byParty: z.record(z.string(), CountSchema).optional(),
    nonpartisan: CountSchema.optional(),
  })
  .refine(
    ({ byParty, nonpartisan }) =>
      nonpartisan === undefined || byParty !== undefined,
    { message: 'A nonpartisan count requires party counts' }
  )
  .refine(
    ({ total, byParty, nonpartisan }) =>
      byParty === undefined ||
      iter(Object.values(byParty)).sum() + (nonpartisan ?? 0) === total,
    { message: 'Party and nonpartisan counts must sum to the total' }
  );

export const PrecinctWithSplitsRegisteredVoterCountsByPartySchema: z.ZodType<PrecinctWithSplitsRegisteredVoterCountsByParty> =
  z.object({
    splits: z.record(z.string(), RegisteredVoterCountSchema),
  });

export const PrecinctRegisteredVoterCountByPartyEntrySchema: z.ZodType<PrecinctRegisteredVoterCountByPartyEntry> =
  z.union([
    RegisteredVoterCountSchema,
    PrecinctWithSplitsRegisteredVoterCountsByPartySchema,
  ]);

export const ElectionRegisteredVoterCountsByPartySchema: z.ZodType<ElectionRegisteredVoterCountsByParty> =
  z.record(z.string(), PrecinctRegisteredVoterCountByPartyEntrySchema);

export function toTotalRegisteredVoterCounts(
  counts: ElectionRegisteredVoterCountsByParty
): ElectionRegisteredVoterCounts {
  const totals: ElectionRegisteredVoterCounts = {};
  for (const [precinctId, entry] of Object.entries(counts)) {
    if (isSplitCounts(entry)) {
      const splitTotals: Record<PrecinctSplitId, number> = {};
      for (const [splitId, count] of Object.entries(entry.splits)) {
        splitTotals[splitId] = count.total;
      }
      totals[precinctId] = { splits: splitTotals };
    } else {
      totals[precinctId] = entry.total;
    }
  }
  return totals;
}

export function fromTotalRegisteredVoterCounts(
  totals: ElectionRegisteredVoterCounts
): ElectionRegisteredVoterCountsByParty {
  const counts: ElectionRegisteredVoterCountsByParty = {};
  for (const [precinctId, entry] of Object.entries(totals)) {
    if (typeof entry === 'number') {
      counts[precinctId] = { total: entry };
    } else {
      const splitCounts: Record<PrecinctSplitId, RegisteredVoterCount> = {};
      for (const [splitId, total] of Object.entries(entry.splits)) {
        splitCounts[splitId] = { total };
      }
      counts[precinctId] = { splits: splitCounts };
    }
  }
  return counts;
}
