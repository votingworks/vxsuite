import { stringify } from 'csv-stringify/sync';
import type {
  Contest,
  Tabulation,
  ElectionDefinition,
  Id,
  Election,
} from '@votingworks/types';
import { type Optional, assert, assertDefined } from '@votingworks/basics';
import {
  combineGroupSpecifierAndFilter,
  getBallotStyleIdPartyIdLookup,
  getEmptyElectionResults,
  getRedactedTallyReportCandidateRows,
  getTallyReportCandidateRows,
  groupMapToGroupList,
  isContestRedacted,
  mergeTabulationGroupMaps,
} from '@votingworks/utils';
import type { Store } from '../store.ts';
import { tabulateElectionResults } from '../tabulation/full_results.ts';
import {
  type CsvMetadataStructure,
  determineCsvMetadataStructure,
  generateBatchLookup,
  generateCsvMetadataHeaders,
  generateCsvTitleRow,
  getCsvMetadataRowValues,
} from './csv_shared.ts';
import { tabulateManualResults } from '../tabulation/manual_results.ts';

/**
 * Filter by party is not supported for tally report CSV exports.
 */
export type CsvTallyReportFilter = Omit<Tabulation.Filter, 'partyIds'>;

/**
 * Group by party is not supported for tally report CSV exports.
 */
export type CsvTallyReportGroupBy = Omit<Tabulation.GroupBy, 'groupByParty'>;

const REDACTED_VALUE = 'REDACTED';

// oxlint-disable-next-line vx/gts-no-return-type-only-generics
function assertIsOptional<T>(_value?: unknown): asserts _value is Optional<T> {
  // noop
}

function generateHeaders({
  election,
  metadataStructure,
  hasManualResults,
}: {
  election: Election;
  metadataStructure: CsvMetadataStructure;
  hasManualResults: boolean;
}): string[] {
  const headers = generateCsvMetadataHeaders({ election, metadataStructure });
  headers.push('Contest', 'Contest ID', 'Selection', 'Selection ID');
  if (hasManualResults) {
    headers.push('Manual Votes', 'Scanned Votes');
  }
  headers.push('Total Votes');
  return headers;
}

function buildRow({
  metadataValues,
  contest,
  selection,
  selectionId,
  scannedVotes,
  hasManualResults,
  manualVotes,
  isRedacted,
}: {
  metadataValues: string[];
  contest: Contest;
  selection: string;
  selectionId: string;
  scannedVotes: number;
  hasManualResults: boolean;
  manualVotes: number;
  isRedacted: boolean;
}): string {
  const values: string[] = [...metadataValues];

  // Contest, Selection, and Tally
  // -----------------------------

  values.push(contest.title, contest.id, selection, selectionId);

  function formatVotes(votes: number): string {
    return isRedacted ? REDACTED_VALUE : votes.toString();
  }

  if (hasManualResults) {
    values.push(formatVotes(manualVotes), formatVotes(scannedVotes));
  }
  values.push(formatVotes(manualVotes + scannedVotes));

  return stringify([values]);
}

interface ScannedAndManualResults {
  scannedResults: Tabulation.ElectionResults;
  manualResults?: Tabulation.ManualElectionResults;
}

function* generateDataRows({
  electionId,
  electionDefinition,
  overallExportFilter,
  resultGroups,
  metadataStructure,
  store,
  hasManualResults,
  redactBelowBallotCount,
}: {
  electionId: Id;
  electionDefinition: ElectionDefinition;
  overallExportFilter: CsvTallyReportFilter;
  resultGroups: Tabulation.GroupList<ScannedAndManualResults>;
  metadataStructure: CsvMetadataStructure;
  store: Store;
  hasManualResults: boolean;
  redactBelowBallotCount?: number;
}): Generator<string> {
  const { election } = electionDefinition;
  const batchLookup = generateBatchLookup(store, electionId);
  const partyIdLookup = getBallotStyleIdPartyIdLookup(election);

  for (const resultsGroup of resultGroups) {
    const groupFilter = combineGroupSpecifierAndFilter(
      resultsGroup,
      overallExportFilter
    );
    const metadataValues = getCsvMetadataRowValues({
      filter: groupFilter,
      metadataStructure,
      electionDefinition,
      batchLookup,
      partyIdLookup,
    });
    const contestIds = new Set(
      store.getFilteredContests({
        election,
        electionId,
        filter: groupFilter,
      })
    );
    const includedContests: Contest[] = [];
    for (const contest of election.contests) {
      if (contestIds.has(contest.id)) {
        includedContests.push(contest);
      }
    }
    const { scannedResults, manualResults } = resultsGroup;

    for (const contest of includedContests) {
      const scannedContestResults = scannedResults.contestResults[contest.id];
      assert(scannedContestResults !== undefined);
      const manualContestResults = manualResults?.contestResults[contest.id];
      const isRedacted = isContestRedacted({
        scannedContestResults,
        manualContestResults,
        redactBelowBallotCount,
      });

      // @coverage-defer
      if (contest.type === 'candidate') {
        assert(scannedContestResults.contestType === 'candidate');
        assertIsOptional<Tabulation.CandidateContestResults>(
          manualContestResults
        );

        const candidateRows = isRedacted
          ? getRedactedTallyReportCandidateRows(contest)
          : getTallyReportCandidateRows({
              contest,
              scannedContestResults,
              manualContestResults,
              aggregateInsignificantWriteIns: false,
            });
        for (const { id, name, scannedTally, manualTally } of candidateRows) {
          yield buildRow({
            metadataValues,
            contest,
            selection: name,
            selectionId: id,
            scannedVotes: scannedTally,
            hasManualResults,
            manualVotes: manualTally,
            isRedacted,
          });
        }
      } else if (contest.type === 'yesno') {
        assert(scannedContestResults.contestType === 'yesno');
        assertIsOptional<Tabulation.YesNoContestResults>(manualContestResults);
        for (const option of contest.options) {
          yield buildRow({
            metadataValues,
            contest,
            selection: option.label,
            selectionId: option.id,
            scannedVotes: assertDefined(
              scannedContestResults.tallies[option.id]
            ),
            hasManualResults,
            manualVotes: manualContestResults
              ? assertDefined(manualContestResults.tallies[option.id])
              : 0,
            isRedacted,
          });
        }
      }

      yield buildRow({
        metadataValues,
        contest,
        selection: 'Overvotes',
        selectionId: 'overvotes',
        scannedVotes: scannedContestResults.overvotes,
        hasManualResults,
        manualVotes: manualContestResults?.overvotes ?? 0,
        isRedacted,
      });

      yield buildRow({
        metadataValues,
        contest,
        selection: 'Undervotes',
        selectionId: 'undervotes',
        scannedVotes: scannedContestResults.undervotes,
        hasManualResults,
        manualVotes: manualContestResults?.undervotes ?? 0,
        isRedacted,
      });

      yield buildRow({
        metadataValues,
        contest,
        selection: 'Ballots Cast',
        selectionId: 'ballots-cast',
        scannedVotes: scannedContestResults.ballots,
        hasManualResults,
        manualVotes: manualContestResults?.ballots ?? 0,
        isRedacted: false,
      });
    }
  }
}

/**
 * Converts a tally for an election to a CSV file (represented as a string) of tally
 * results. Results are filtered by the `filter` parameter and grouped according to
 * the `groupBy` parameter. Each row is labelled with metadata according to its group
 * and the overall export's filter. Vote counts for contests with fewer than
 * `redactBelowBallotCount` ballots are replaced with `REDACTED`.
 *
 * Returns the file as a `NodeJS.ReadableStream` emitting line by line.
 */
export async function* generateTallyReportCsv({
  store,
  filter = {},
  groupBy = {},
  filename,
  redactBelowBallotCount,
}: {
  store: Store;
  filter?: CsvTallyReportFilter;
  groupBy?: CsvTallyReportGroupBy;
  filename: string;
  redactBelowBallotCount?: number;
}): AsyncGenerator<string> {
  const electionId = store.getCurrentElectionId();
  assert(electionId !== undefined);
  const { electionDefinition } = assertDefined(store.getElection(electionId));
  const { election } = electionDefinition;

  const metadataStructure = determineCsvMetadataStructure({
    filter,
    groupBy,
  });

  // calculate scanned and manual results separately
  const allScannedResults = await tabulateElectionResults({
    electionId,
    store,
    filter,
    groupBy,
    includeManualResults: false,
    includeWriteInAdjudicationResults: true,
  });
  const manualTabulationResult = tabulateManualResults({
    electionId,
    store,
    filter,
    groupBy,
  });
  const allManualResults = manualTabulationResult.isOk()
    ? manualTabulationResult.ok()
    : {};
  const hasManualResults = Object.keys(allManualResults).length > 0;
  const resultGroups: Tabulation.GroupList<ScannedAndManualResults> =
    groupMapToGroupList(
      mergeTabulationGroupMaps(
        allScannedResults,
        allManualResults,
        (scannedResults, manualResults) => ({
          scannedResults: scannedResults ?? getEmptyElectionResults(election),
          manualResults,
        })
      )
    );

  yield stringify([
    generateCsvTitleRow({ filename, electionDefinition }),
    generateHeaders({
      election,
      metadataStructure,
      hasManualResults,
    }),
  ]);
  yield* generateDataRows({
    electionDefinition,
    electionId,
    overallExportFilter: filter,
    resultGroups,
    metadataStructure,
    store,
    hasManualResults,
    redactBelowBallotCount,
  });
}
