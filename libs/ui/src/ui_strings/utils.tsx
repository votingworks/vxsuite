import React from 'react';

import { throwIllegalValue } from '@votingworks/basics';
import {
  type BallotStyle,
  type Candidate,
  type Election,
  type Parties,
  type Party,
  getCandidateParties,
  getPartyForBallotStyle,
  getPrimaryElectionType,
  pollingPlaceFromElection,
} from '@votingworks/types';

import { appStrings } from './app_strings.tsx';
import { electionStrings } from './election_strings.tsx';

/**
 * Convenience component for rendering a translated list of parties associated
 * with a given candidate, along with the relevant audio.
 */
export function CandidatePartyList(props: {
  candidate: Candidate;
  electionParties: Parties;
}): JSX.Element {
  const { candidate, electionParties } = props;

  return (
    <React.Fragment>
      {getCandidateParties(electionParties, candidate).map((party, i) => (
        <React.Fragment key={party.id}>
          {/*
           * TODO(kofi): This comma-delimiting isn't properly
           * internationalized (comma character is rendered differently in
           * different languages/character sets) -- need to figure out a clean
           * way to do this.
           */}
          {i > 0 && <React.Fragment>, </React.Fragment>}
          {electionStrings.partyName(party)}
        </React.Fragment>
      ))}
    </React.Fragment>
  );
}

export function PollingPlaceName(props: {
  election: Election;
  id?: string;
}): React.ReactNode {
  const { election, id } = props;

  if (!id) return null;

  return electionStrings.pollingPlaceName(
    pollingPlaceFromElection(election, id)
  );
}

/**
 * The ballot subtitle to display for a closed primary election, or `null` for
 * all other election types.
 */
export function primaryBallotSubtitle(
  election: Election,
  ballotStyle: BallotStyle
): JSX.Element | null {
  return primaryPartyOrNonPartisanString({
    ballotStyle,
    election,
    nonPartisanString: appStrings.titleNonPartisanPrimaryBallot,
    partyString: electionStrings.partyFullName,
  });
}

/**
 * The party/nonpartisan label to display for a closed primary election, or
 * `null` for all other election types.
 */
export function primaryBallotLabel(
  election: Election,
  ballotStyle: BallotStyle
): JSX.Element | null {
  return primaryPartyOrNonPartisanString({
    ballotStyle,
    election,
    nonPartisanString: appStrings.labelNonPartisan,
    partyString: electionStrings.partyName,
  });
}

/**
 * For closed primary elections, renders `partyString` for partisan ballots, or
 * `nonPartisanString` for nonpartisan ballots.
 *
 * Returns `null` for all other election/ballot types.
 */
function primaryPartyOrNonPartisanString(params: {
  ballotStyle: BallotStyle;
  election: Election;
  nonPartisanString: () => JSX.Element;
  partyString: (p: Party) => JSX.Element;
}): JSX.Element | null {
  const { ballotStyle, election, nonPartisanString, partyString } = params;

  const primaryType = getPrimaryElectionType(election);
  switch (primaryType) {
    case null:
    case 'combined':
      return null;

    case 'closed': {
      const party = getPartyForBallotStyle(election, ballotStyle);
      return party ? partyString(party) : nonPartisanString();
    }

    default:
      throwIllegalValue(primaryType);
  }
}
