import type { Tabulation } from '@votingworks/types';

export function combineGroupSpecifierAndFilter(
  group: Tabulation.GroupSpecifier,
  filter: Tabulation.Filter
): Tabulation.Filter {
  return {
    ...filter,
    ballotStyleGroupIds: group.ballotStyleGroupId
      ? [group.ballotStyleGroupId]
      : filter.ballotStyleGroupIds,
    partyIds: group.partyId ? [group.partyId] : filter.partyIds,
    precinctIds: group.precinctId ? [group.precinctId] : filter.precinctIds,
    scannerIds: group.scannerId ? [group.scannerId] : filter.scannerIds,
    batchIds: group.batchId ? [group.batchId] : filter.batchIds,
    pollingPlaceIds: group.pollingPlaceId
      ? [group.pollingPlaceId]
      : filter.pollingPlaceIds,
    votingMethods: group.votingMethod
      ? [group.votingMethod]
      : filter.votingMethods,
    reportingStatus: group.reportingStatus ?? filter.reportingStatus,
  };
}

/**
 * Currently, if results are split by a batch attribute (batch, scanner, batch
 * date, or polling place) then they are opportunistic, only including non-zero
 * splits.
 */
export function groupBySupportsZeroSplits(
  groupBy: Tabulation.GroupBy
): boolean {
  if (
    groupBy.groupByBatch ||
    groupBy.groupByScanner ||
    groupBy.groupByBatchDate ||
    groupBy.groupByPollingPlace
  ) {
    return false;
  }

  return true;
}

export function isGroupByEmpty(groupBy: Tabulation.GroupBy): boolean {
  return !(
    groupBy.groupByBallotStyle ||
    groupBy.groupByBatch ||
    groupBy.groupByPrecinct ||
    groupBy.groupByParty ||
    groupBy.groupByScanner ||
    groupBy.groupByVotingMethod ||
    groupBy.groupByBatchDate ||
    groupBy.groupByPollingPlace ||
    groupBy.groupByReportingStatus
  );
}

export function isFilterEmpty(filter: Tabulation.Filter): boolean {
  return !(
    filter.ballotStyleGroupIds ||
    filter.partyIds ||
    filter.precinctIds ||
    filter.scannerIds ||
    filter.batchIds ||
    filter.pollingPlaceIds ||
    filter.votingMethods ||
    filter.reportingStatus
  );
}
