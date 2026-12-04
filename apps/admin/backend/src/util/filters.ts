import {
  type Admin,
  type Election,
  pollingPlaceFromElection,
  pollingPlacePrecinctIds,
  type PrecinctId,
  Tabulation,
} from '@votingworks/types';
import { getGroupedBallotStyles } from '@votingworks/utils';

/**
 * Intersects two lists of values. The second list is optional; when it is
 * omitted, the first list is returned unchanged.
 */
function intersect<T>(values: T[], otherValues?: T[]): T[] {
  return otherValues
    ? values.filter((value) => otherValues.includes(value))
    : values;
}

/**
 * Reduces the higher-level dimensions the frontend filter interface offers
 * into the lower-level cast vote record dimensions that tabulation can query
 * on, intersecting with any filter the user already placed on those lower-level
 * dimensions.
 *
 * District has a many-to-many relationship with ballot styles, so district
 * filters reduce to ballot style filters.
 */
export function convertFrontendFilter(
  frontendFilter: Admin.FrontendReportingFilter,
  election: Election
): Admin.ReportingFilter {
  const { districtIds, ...filter } = frontendFilter;
  if (!districtIds) return filter;

  const districtBallotStyleGroupIds = getGroupedBallotStyles(
    election.ballotStyles
  )
    .filter((bs) =>
      bs.districts.some((districtId) => districtIds.includes(districtId))
    )
    .map((bs) => bs.id);

  return {
    ...filter,
    ballotStyleGroupIds: intersect(
      districtBallotStyleGroupIds,
      filter.ballotStyleGroupIds
    ),
  };
}

/**
 * The precincts a filter restricts ballots to, for the queries that work from
 * the election definition rather than from cast vote records. Polling place is
 * an attribute of a batch, not of a ballot style, so there a polling place
 * filter can only be applied as the precincts the polling places cover.
 *
 * A polling place that covers only some splits of a precinct still contributes
 * the whole precinct, so its report may list contests that only the precinct's
 * other splits vote on. We accept that imprecision rather than reducing to
 * ballot styles.
 */
export function getFilterPrecinctIds(
  election: Election,
  filter: Tabulation.Filter
): PrecinctId[] | undefined {
  const { pollingPlaceIds, precinctIds } = filter;
  if (
    !pollingPlaceIds ||
    pollingPlaceIds.includes(Tabulation.MANUAL_POLLING_PLACE_ID)
  ) {
    return precinctIds;
  }

  return intersect(
    pollingPlaceIds.flatMap((pollingPlaceId) => [
      ...pollingPlacePrecinctIds(
        pollingPlaceFromElection(election, pollingPlaceId)
      ),
    ]),
    precinctIds
  );
}

/**
 * Confirm that filter doesn't contain dimensions which should have been pre-processed.
 */
export function assertIsBackendFilter(filter?: Admin.ReportingFilter): void {
  if (filter && 'districtIds' in filter) {
    throw new Error(
      'filter contains unused dimension "districtIds" - does that need to be converted to ballotStyleIds?'
    );
  }
}
