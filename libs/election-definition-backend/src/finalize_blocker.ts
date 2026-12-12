import {
  type BallotStyle,
  type Contest,
  type ElectionRegisteredVoterCountsByParty,
  type ElectionType,
  getPrecinctsWithoutAbsenteePollingPlace,
  hasPartialRegisteredVoterCounts,
  type Party,
  type PollingPlace,
  type Precinct,
  type PrimaryElectionType,
  type SystemLimitViolation,
} from '@votingworks/types';
import {
  hasValidRegisteredVoterCountParties,
  systemLimitViolationToString,
} from '@votingworks/utils';
import type { StateFeaturesConfig } from './state_features.ts';

/** Why an election's ballots can't be finalized yet. */
export interface FinalizeBlocker {
  title: string;
  message: string;
  severity?: 'warning';
}

/**
 * Returns the first reason the election's ballots can't be finalized, if any.
 */
export function getFinalizeBlocker({
  appName,
  features,
  electionType,
  primaryType,
  parties,
  ballotStyles,
  contests,
  precincts,
  registeredVoterCounts,
  pollingPlaces,
  systemLimitViolation,
}: {
  appName: string;
  features: StateFeaturesConfig;
  electionType: ElectionType;
  primaryType?: PrimaryElectionType | null;
  parties: readonly Party[];
  ballotStyles: readonly BallotStyle[];
  contests: readonly Contest[];
  precincts: readonly Precinct[];
  registeredVoterCounts: ElectionRegisteredVoterCountsByParty;
  pollingPlaces: readonly PollingPlace[];
  systemLimitViolation?: SystemLimitViolation;
}): FinalizeBlocker | undefined {
  if (ballotStyles.length === 0) {
    return {
      title: 'Ballots Incomplete',
      message: `${appName} will create ballot styles for your election once you have created districts, precincts, and contests.`,
    };
  }

  if (
    features.STRAIGHT_PARTY_VOTING &&
    electionType === 'general' &&
    !contests.some((contest) => contest.type === 'straight-party')
  ) {
    return {
      title: 'Cannot generate straight party contest',
      message:
        'To generate the straight party contest, the election must include a district that covers every precinct.',
    };
  }

  if (hasPartialRegisteredVoterCounts(precincts, registeredVoterCounts)) {
    return {
      title:
        'Registered voter counts must be provided for all precincts and splits, or none.',
      message:
        'Registered voter counts are set for some precincts but not all. Set counts for all precincts or remove them from all precincts before finalizing.',
    };
  }

  if (
    !hasValidRegisteredVoterCountParties(
      {
        type: electionType,
        primaryType: primaryType ?? undefined,
        parties,
        ballotStyles,
        precincts,
      },
      registeredVoterCounts
    )
  ) {
    return {
      title: 'Registered voter counts must include every party.',
      message:
        'Some precincts or splits are missing a registered voter count for a party. Enter counts for every party on the Registered Voters tab before finalizing.',
    };
  }

  if (
    features.EDIT_POLLING_PLACES &&
    !features.OMIT_ABSENTEE_POLLING_PLACES &&
    getPrecinctsWithoutAbsenteePollingPlace(precincts, pollingPlaces).length > 0
  ) {
    return {
      title: 'Absentee polling places must cover every precinct.',
      message:
        'Every precinct must be covered by an absentee polling place, so that centrally-scanned ballots have a location to be tabulated under. Add or edit absentee polling places to cover all precincts before finalizing.',
    };
  }

  if (systemLimitViolation) {
    return {
      title: 'Election Exceeds System Limits',
      message: `${systemLimitViolationToString(systemLimitViolation)} Edit the election to stay within system limits before finalizing.`,
      severity: 'warning',
    };
  }

  return undefined;
}
