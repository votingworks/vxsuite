import type { Id, Tabulation } from '@votingworks/types';
import {
  combineElectionResults,
  convertManualElectionResults,
  mergeWriteInTallies,
  mergeTabulationGroupMaps,
  tabulateCastVoteRecords as tabulateFilteredCastVoteRecords,
  groupBySupportsZeroSplits,
} from '@votingworks/utils';
import { assert, assertDefined } from '@votingworks/basics';
import memoize from 'lodash.memoize';
import hash from 'object-hash';
import type { Store } from '../store.ts';
import {
  getEmptyElectionWriteInSummary,
  modifyElectionResultsWithWriteInSummary,
  tabulateWriteInTallies,
} from './write_ins.ts';
import { tabulateManualResults } from './manual_results.ts';
import { rootDebug } from '../util/debug.ts';
import { assertIsBackendFilter } from '../util/filters.ts';
import { LeastRecentlyUsedMap } from '../util/lru_map.ts';

const debug = rootDebug.extend('tabulation');

/**
 * Tabulate cast vote records with no write-in adjudication information.
 */
export function tabulateCastVoteRecords({
  electionId,
  store,
  filter = {},
  groupBy = {},
}: {
  electionId: Id;
  store: Store;
  filter?: Tabulation.Filter;
  groupBy?: Tabulation.GroupBy;
}): Promise<Tabulation.ElectionResultsGroupMap> {
  assertIsBackendFilter(filter);
  const {
    electionDefinition: { election },
  } = assertDefined(store.getElection(electionId));

  // i.e. what pages need to be included on a report
  debug('determining what election result groups we expect, if any');
  const expectedGroups = groupBySupportsZeroSplits(groupBy)
    ? store.getTabulationGroups({
        electionId,
        election,
        groupBy,
        filter,
      })
    : undefined;

  debug('tabulating filtered cast vote records from the store');
  return tabulateFilteredCastVoteRecords({
    cvrs: store.getCastVoteRecords({
      electionId,
      election,
      filter,
      excludeWithheldBallots: true,
    }),
    election,
    groupBy,
    expectedGroups,
  });
}

// Replace the default `Map` cache with an LRU cache to avoid memory leaks.
memoize.Cache = LeastRecentlyUsedMap;

/**
 * Memoized version of `tabulateCastVoteRecords`.
 */
const tabulateCastVoteRecordsMemoized = memoize(
  tabulateCastVoteRecords,
  ({ store, electionId, filter, groupBy }) =>
    hash(
      {
        cvrsDataVersion: store.getCastVoteRecordsDataVersion(electionId),
        electionId,
        filter,
        groupBy,
      },
      {
        unorderedArrays: true,
        unorderedObjects: true,
      }
    )
);

/**
 * Tabulate election results including all scanned and adjudicated information.
 */
export async function tabulateElectionResults({
  electionId,
  store,
  filter = {},
  groupBy = {},
  includeWriteInAdjudicationResults,
  includeManualResults,
}: {
  electionId: Id;
  store: Store;
  filter?: Tabulation.Filter;
  groupBy?: Tabulation.GroupBy;
  includeWriteInAdjudicationResults?: boolean;
  includeManualResults?: boolean;
}): Promise<Tabulation.ElectionResultsGroupMap> {
  debug('tabulating election results');
  const {
    electionDefinition: { election },
  } = assertDefined(store.getElection(electionId));

  debug('tabulating CVRs, ignoring write-in adjudication results');
  // Uncommitted data must not be cached: its data version is reused after a
  // commit adds more rows or a rollback reverts the version.
  const tabulate = store.isInTransaction()
    ? tabulateCastVoteRecords
    : tabulateCastVoteRecordsMemoized;
  let groupedElectionResults = await tabulate({
    electionId,
    store,
    filter,
    groupBy,
  });

  // replace bucketed write-in counts with write-in adjudication data
  // if specified
  if (includeWriteInAdjudicationResults) {
    debug('tabulating write-in adjudication results');
    const groupedWriteInSummaries = tabulateWriteInTallies({
      electionId,
      store,
      filter,
      groupBy,
      includeUnallocablePendingWriteInsAsPending: false,
      excludeWithheldBallots: true,
    });

    debug('merging write-in adjudication results into CVR results');
    groupedElectionResults = mergeTabulationGroupMaps(
      groupedElectionResults,
      groupedWriteInSummaries,
      (electionResults, writeInSummary) => {
        assert(electionResults); // results must exist if there is write-in data
        return modifyElectionResultsWithWriteInSummary(
          electionResults,
          writeInSummary ?? getEmptyElectionWriteInSummary(election)
        );
      }
    );
  }

  // include manual results if specified
  if (includeManualResults) {
    debug('tabulating manual results');
    const queryResult = tabulateManualResults({
      electionId,
      store,
      filter,
      groupBy,
    });

    // ignore manual results if the tabulation is not successful
    if (queryResult.isOk()) {
      debug('merging manual results into CVR results');
      const groupedManualResults = queryResult.ok();
      groupedElectionResults = mergeTabulationGroupMaps(
        groupedElectionResults,
        groupedManualResults,
        (scannedResults, manualResults) => {
          const resultsToCombine: Tabulation.ElectionResults[] = [];
          // @coverage-defer
          if (scannedResults) {
            resultsToCombine.push(scannedResults);
          }
          if (manualResults) {
            if (includeWriteInAdjudicationResults) {
              resultsToCombine.push(
                convertManualElectionResults(manualResults)
              );
            } else {
              resultsToCombine.push(
                convertManualElectionResults(mergeWriteInTallies(manualResults))
              );
            }
          }
          return combineElectionResults({
            election,
            allElectionResults: resultsToCombine,
          });
        }
      );
    } /* @coverage-exclude: debug only */ else {
      debug('filter or group by is not compatible with manual results');
    }
  }

  debug('done tabulating election results');
  return groupedElectionResults;
}
