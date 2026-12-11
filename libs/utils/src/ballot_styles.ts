import {
  type Result,
  assertDefined,
  err,
  deepEqual,
  iter,
  ok,
  type Optional,
} from '@votingworks/basics';
import {
  type BallotStyle,
  type BallotStyleGroupId,
  type BallotStyleId,
  type BallotStyleGroup,
  type LanguageCode,
  type Party,
  type Election,
  type PrecinctOrSplit,
  hasSplits,
  Tabulation,
  type PartyId,
  getPrimaryElectionType,
} from '@votingworks/types';

const ID_LANGUAGES_SEPARATOR = '_';
const GROUP_ID_PARTS_SEPARATOR = '-';

export function generateBallotStyleGroupId(params: {
  ballotStyleIndex: number;
  rotationIndex?: number;
  party?: Pick<Party, 'abbrev'>;
}): BallotStyleGroupId {
  // @coverage-defer
  const indexString = params.rotationIndex
    ? `${params.ballotStyleIndex}${GROUP_ID_PARTS_SEPARATOR}${params.rotationIndex}`
    : params.ballotStyleIndex.toString();
  return params.party
    ? `${indexString}${GROUP_ID_PARTS_SEPARATOR}${params.party.abbrev}`
    : indexString;
}

/**
 * Generates a ballot style ID based on the given parameters in the format:
 * `<index>[.<rotationIndex>][-<partyAbbreviation>]_<languageCode1>[_<languageCode2>...]`
 */
export function generateBallotStyleId(params: {
  ballotStyleIndex: number;
  rotationIndex?: number;
  languages: string[];
  party?: Pick<Party, 'abbrev'>;
}): BallotStyleId {
  return [generateBallotStyleGroupId(params), ...params.languages].join(
    ID_LANGUAGES_SEPARATOR
  );
}

function getBallotStyleGroupMap(
  ballotStyles: readonly BallotStyle[]
): Map<BallotStyleGroupId, Set<BallotStyle>> {
  return iter(ballotStyles).toMap((b) => b.groupId);
}

/**
 * Returns a language-specific ballot style, for the given
 * {@link targetBallotStyleLanguage}, that belongs to the same
 * language-agnostic ballot style group as the given
 * {@link sourceBallotStyleId}.
 */
export function getRelatedBallotStyle(params: {
  ballotStyles: readonly BallotStyle[];
  sourceBallotStyleId: BallotStyleId;
  targetBallotStyleLanguage: string;
}): Result<BallotStyle, string> {
  const { ballotStyles, sourceBallotStyleId, targetBallotStyleLanguage } =
    params;

  const sourceBallotStyle = ballotStyles.find(
    (b) => b.id === sourceBallotStyleId
  );
  if (!sourceBallotStyle) {
    return err(`ballot style not found: ${sourceBallotStyleId}`);
  }

  const ballotStyleGroups = getBallotStyleGroupMap(ballotStyles);
  const matchingGroup = assertDefined(
    ballotStyleGroups.get(sourceBallotStyle.groupId)
  );

  const destinationBallotStyle = iter(matchingGroup).find((b) =>
    deepEqual(b.languages, [targetBallotStyleLanguage])
  );
  if (!destinationBallotStyle) {
    return err('destination ballot style not found');
  }

  return ok(destinationBallotStyle);
}

/**
 * Returns ballot style group details from the given total set of ballot styles.
 */
export function getGroupedBallotStyles(
  ballotStyles: readonly BallotStyle[]
): BallotStyleGroup[] {
  const ballotStylesByGroupId = getBallotStyleGroupMap(ballotStyles);
  return iter(ballotStylesByGroupId.keys())
    .map((groupId) => {
      const ballotStyleGroup = assertDefined(
        ballotStylesByGroupId.get(groupId)
      );
      let englishBallotStyle: BallotStyle | undefined;

      for (const ballotStyle of ballotStyleGroup) {
        if (deepEqual(ballotStyle.languages, ['en'])) {
          englishBallotStyle = ballotStyle;
        }
      }

      const defaultLanguageBallotStyle = assertDefined(
        englishBallotStyle,
        'Expected at least one English language ballot style per ballot style group.'
      );
      return {
        ...defaultLanguageBallotStyle,
        id: groupId,
        ballotStyles: Array.from(ballotStyleGroup),
        defaultLanguageBallotStyle,
      };
    })
    .toArray();
}

/**
 * Finds a {@link BallotStyleGroup} by the given ID.
 */
export function getBallotStyleGroup({
  election,
  ballotStyleGroupId,
}: {
  election: Election;
  ballotStyleGroupId: BallotStyleGroupId;
}): BallotStyleGroup | undefined {
  return getGroupedBallotStyles(election.ballotStyles).find(
    (group) => group.id === ballotStyleGroupId
  );
}

/**
 * Returns the default-language ballot style ID of the given ballot style's
 * group, along with the given ballot style's language.
 *
 * @example
 * getDefaultLanguageBallotStyleAndLanguage({ election, ballotStyleId: '1_es-US' });
 * // => { ballotStyleId: '1_en', languageCode: 'es-US' }
 */
export function getDefaultLanguageBallotStyleAndLanguage({
  election,
  ballotStyleId,
}: {
  election: Election;
  ballotStyleId: BallotStyleId;
}): { ballotStyleId: BallotStyleId; languageCode: LanguageCode } | undefined {
  const ballotStyle = election.ballotStyles.find((b) => b.id === ballotStyleId);
  if (!ballotStyle) return undefined;

  const group = assertDefined(
    getBallotStyleGroup({ election, ballotStyleGroupId: ballotStyle.groupId })
  );
  return {
    ballotStyleId: group.defaultLanguageBallotStyle.id,
    languageCode: assertDefined(ballotStyle.languages[0]) as LanguageCode,
  };
}

function hasMatchingDistrictIds(
  ballotStyle: Pick<BallotStyle, 'districts'>,
  precinctOrSplit: PrecinctOrSplit
): boolean {
  const precinctOrSplitDistrictIds = precinctOrSplit.split
    ? precinctOrSplit.split.districtIds
    : precinctOrSplit.precinct.districtIds;
  return deepEqual(
    [...ballotStyle.districts].sort(),
    [...precinctOrSplitDistrictIds].sort()
  );
}

/**
 * Given a precinct or split, returns its associated ballot style groups (there
 * may be multiple since each party has a ballot style in a primary election).
 */
export function getBallotStyleGroupsForPrecinctOrSplit({
  election,
  precinctOrSplit,
}: {
  election: Election;
  precinctOrSplit: PrecinctOrSplit;
}): BallotStyleGroup[] {
  return getGroupedBallotStyles(election.ballotStyles).filter(
    (ballotStyleGroup) =>
      ballotStyleHasPrecinctOrSplit(ballotStyleGroup, precinctOrSplit)
  );
}

export function ballotStyleHasPrecinctOrSplit(
  ballotStyle: Pick<BallotStyle, 'precincts' | 'districts'>,
  precinctOrSplit: PrecinctOrSplit
): boolean {
  return (
    ballotStyle.precincts.includes(precinctOrSplit.precinct.id) &&
    hasMatchingDistrictIds(ballotStyle, precinctOrSplit)
  );
}

/**
 * Given a ballot style, returns the precincts and splits that are associated
 * with it.
 */
export function getPrecinctsAndSplitsForBallotStyle({
  election,
  ballotStyle,
}: {
  election: Election;
  ballotStyle: BallotStyle;
}): PrecinctOrSplit[] {
  return election.precincts
    .flatMap((precinct): PrecinctOrSplit[] =>
      hasSplits(precinct)
        ? precinct.splits.map((split) => ({ precinct, split }))
        : [{ precinct }]
    )
    .filter((precinctOrSplit) =>
      ballotStyleHasPrecinctOrSplit(ballotStyle, precinctOrSplit)
    );
}

/**
 * Tries to determine party ID from ballot style ID if not available directly.
 *
 * Returns {@link Tabulation.NO_PARTY_ID} when inferring party ID for
 * nonpartisan closed-primary ballot styles.
 */
export function determinePartyId<T>(
  election: Election,
  group: Tabulation.GroupOf<T>
): Optional<PartyId | Tabulation.NoPartyId> {
  if (group.partyId) return group.partyId;

  if (getPrimaryElectionType(election) !== 'closed') return undefined;
  if (!group.ballotStyleGroupId) return undefined;

  const ballotStyle = election.ballotStyles.find(
    (bs) => bs.groupId === group.ballotStyleGroupId
  );

  return ballotStyle
    ? (ballotStyle.partyId ?? Tabulation.NO_PARTY_ID)
    : undefined;
}
