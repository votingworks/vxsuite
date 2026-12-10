import {
  type Election,
  type BallotStyleId,
  type Id,
  type PrecinctId,
  type LanguageCode,
  type BallotPrintCount,
  findPrecinctOrSplit,
} from '@votingworks/types';

import { assert, assertDefined, find } from '@votingworks/basics';
import {
  ballotStyleHasPrecinctOrSplit,
  getPrecinctsAndSplitsForBallotStyle,
} from '@votingworks/utils';
import { getBallotPartyLabel } from '@votingworks/ui';
import type { BallotPrintCountRow } from '../store.ts';

export interface FindBallotStyleArgs {
  precinctId: PrecinctId;
  splitId?: Id;
  languageCode: LanguageCode;
  partyId?: Id;
}

export function getLanguageForBallotStyle({
  ballotStyleId,
  election,
}: {
  ballotStyleId: BallotStyleId;
  election: Election;
}): LanguageCode {
  const ballotStyle = find(
    election.ballotStyles,
    (bs) => bs.id === ballotStyleId
  );
  return assertDefined(
    ballotStyle.languages,
    `No languages found for ballot style ${ballotStyleId}`
  )[0] as LanguageCode;
}

export function findBallotStyleId(
  election: Pick<Election, 'ballotStyles' | 'precincts'>,
  args: FindBallotStyleArgs
): BallotStyleId {
  const { precinctId, languageCode, splitId, partyId } = args;

  assert(
    partyId === undefined || partyId.trim().length > 0,
    'partyId must not be an empty string'
  );

  const precinctOrSplitId = splitId || precinctId;
  const precinctOrSplit = assertDefined(
    findPrecinctOrSplit(election.precincts, { precinctId, splitId }),
    `No precinct or split with id ${precinctOrSplitId} found`
  );

  const ballotStyle = election.ballotStyles.find(
    (bs) =>
      bs.partyId === partyId &&
      bs.languages[0] === languageCode &&
      ballotStyleHasPrecinctOrSplit(bs, precinctOrSplit)
  );

  return assertDefined(
    ballotStyle?.id,
    `No ballot style found for ${JSON.stringify(args)}`
  );
}

export function addBallotsPropsToPrintCountRow(
  election: Election,
  printCountRow: BallotPrintCountRow
): BallotPrintCount {
  const { ballotStyleId } = printCountRow;
  const ballotStyle = election.ballotStyles.find(
    (bs) => bs.id === ballotStyleId
  );
  assert(ballotStyle, `No ballot style found with id ${ballotStyleId}`);

  const precinct = assertDefined(
    find(election.precincts, (p) => p.id === printCountRow.precinctId)
  );

  const precinctAndSplitsForBallotStyle = getPrecinctsAndSplitsForBallotStyle({
    election,
    ballotStyle,
  });

  // getPrecinctsAndSplitsForBallotStyle will return at most one matching precinct or split
  // per precinctId, as splits within a precinct cannot share ballot styles, so we
  // can find the matching precinct or split by precinct id alone
  const matchingPrecinctOrSplit = assertDefined(
    precinctAndSplitsForBallotStyle.find(
      (ps) => ps.precinct.id === precinct.id
    ),
    'No matching precinct or split found for ballot style'
  );
  const precinctOrSplitName = matchingPrecinctOrSplit.split
    ? `${matchingPrecinctOrSplit.precinct.name} - ${matchingPrecinctOrSplit.split.name}`
    : matchingPrecinctOrSplit.precinct.name;

  // We only support one language per ballot style
  const languageCode = assertDefined(ballotStyle.languages)[0] as LanguageCode;

  return {
    ...printCountRow,
    precinctOrSplitName,
    languageCode,
    partyName: getBallotPartyLabel({ election, ballotStyle }) ?? undefined,
  };
}
