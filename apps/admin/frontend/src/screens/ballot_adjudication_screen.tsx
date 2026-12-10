import React, { useContext, useEffect, useRef, useState } from 'react';
import {
  Button,
  Icons,
  Loading,
  Main,
  Modal,
  P,
  Screen,
  styled,
} from '@votingworks/ui';
import {
  AdjudicationReason,
  type ContestId,
  type Election,
  type Id,
  type Side,
  type SystemSettings,
} from '@votingworks/types';
import { format, selectedStraightPartyId } from '@votingworks/utils';
import type {
  AdjudicatedCvrContest,
  AdjudicationError,
  BallotAdjudicationData,
  BallotImages,
  ContestAdjudicationData,
  WriteInCandidateRecord,
} from '@votingworks/admin-backend';
import { useHistory } from 'react-router-dom';
import { assert, assertDefined, deepEqual, find } from '@votingworks/basics';
import {
  adjudicateCvr,
  claimAndLoadBallot,
  getBallotAdjudicationQueue,
  getBallotImages,
  getNextCvrIdForBallotAdjudication,
  getSystemSettings,
  getWriteInCandidates,
  releaseBallotAdjudicationClaim,
  useApiClient,
} from '../api.ts';
import { routerPaths } from '../router_paths.ts';
import {
  BallotStaticImageViewer,
  UnableToLoadImageCallout,
} from '../components/adjudication_ballot_image_viewer.tsx';
import { AdjudicationContestList } from '../components/adjudication_contest_list.tsx';
import { AppContext } from '../contexts/app_context.ts';
import { ContestAdjudicationScreen } from './contest_adjudication_screen.tsx';
import {
  type AdjudicatedContests,
  adjudicatedVotes,
  type ContestListItem,
  deriveCrossoverVoteStatus,
  isContestFlaggedForAdjudication,
  isContestTagOnlyUndervote,
  newWriteInNamesFromOtherContests,
} from '../utils/adjudication.ts';
import { DiscardChangesModal } from '../components/discard_changes_modal.tsx';

const ADJUDICATION_PANEL_WIDTH = '23.5rem';
const DEFAULT_PADDING = '0.75rem';

const BallotPanel = styled.div`
  background: black;
  flex: 1;
  position: relative;
`;

const SmallText = styled(P)`
  color: ${(p) => p.theme.colors.onBackgroundMuted};
  font-size: 0.875rem;
  font-weight: 500;
  line-height: 1;
  margin: 0;
`;

const AdjudicationPanel = styled.div`
  display: flex;
  flex-direction: column;
  height: 100vh;
  width: ${ADJUDICATION_PANEL_WIDTH};
  border-left: 4px solid black;
`;

const EscalatedBanner = styled.div`
  display: flex;
  align-items: center;
  gap: 0.5rem;
  padding: 0.5rem 1rem;
  background-color: ${(p) => p.theme.colors.warningContainer};
  font-size: 0.85rem;
  font-weight: ${(p) => p.theme.sizes.fontWeight.semiBold};
`;

const PanelHeader = styled.div`
  display: flex;
  justify-content: space-between;
  align-items: center;
  padding: ${DEFAULT_PADDING};
  background: ${(p) => p.theme.colors.inverseBackground};
  color: ${(p) => p.theme.colors.onInverse};
  flex-shrink: 0;
`;

const BallotInfo = styled.div`
  display: flex;
  flex-direction: column;
`;

const BallotInfoText = styled.p`
  font-size: 1.125rem;
  font-weight: 600;
  line-height: 1;
  margin: 0;
`;

const PanelFooter = styled.div`
  display: flex;
  flex-direction: column;
  gap: 0.5rem;
  padding: ${DEFAULT_PADDING};
  background: ${(p) => p.theme.colors.container};
  border-top: ${(p) => p.theme.sizes.bordersRem.hairline}rem solid
    ${(p) => p.theme.colors.outline};
  flex-shrink: 0;
`;

const FooterNav = styled.div`
  display: flex;
  flex-direction: row-reverse;
  gap: 0.5rem;
`;

const PrimaryNavButton = styled(Button)`
  flex-grow: 1;
`;

const EscalateNavButton = styled(Button)`
  min-width: 5.5rem;
`;

const SecondaryNavButton = styled(Button)`
  width: 5.5rem;
`;

const ModalActions = styled.div`
  display: flex;
  gap: 0.5rem;

  button {
    flex: 1 1 0;
  }
`;

const ClaimedBallotOverlay = styled.div`
  display: flex;
  flex: 1;
  align-items: center;
  justify-content: center;
  padding: 2rem;
  text-align: center;
  color: ${(p) => p.theme.colors.onBackground};
  opacity: 0.8;
`;

function contestListItems(
  ballotImages: BallotImages,
  contestAdjudicationData: ContestAdjudicationData[],
  adjudicatedContests: AdjudicatedContests,
  election: Election
): ContestListItem[] {
  const contestsById = new Map(election.contests.map((c) => [c.id, c]));
  const baseItems = contestAdjudicationData.map((data) => ({
    contest: assertDefined(contestsById.get(data.contestId)),
    adjudicationData: data,
    isResolved: !data.tag || adjudicatedContests.has(data.contestId),
  }));
  const { front, back } = ballotImages;
  if (front.type === 'bmd') {
    return baseItems.map((item) => ({ ...item, side: 'front' }));
  }
  assert(back.type === 'hmpb');
  const frontContestIds = new Set(
    front.layout.contests.map((c) => c.contestId)
  );
  return baseItems.map((item) => ({
    ...item,
    side: frontContestIds.has(item.contest.id) ? 'front' : 'back',
  }));
}

export function BallotAdjudicationScreenWrapper({
  escalatedOnly = false,
}: {
  escalatedOnly?: boolean;
}): JSX.Element {
  const queueInput = escalatedOnly ? { escalatedOnly } : {};
  const ballotQueueQuery = getBallotAdjudicationQueue.useQuery(queueInput);
  const nextCvrIdQuery = getNextCvrIdForBallotAdjudication.useQuery(queueInput);

  if (!ballotQueueQuery.isSuccess || !nextCvrIdQuery.isSuccess) {
    return (
      <Screen>
        <Main flexRow>
          <Loading isFullscreen />
        </Main>
      </Screen>
    );
  }

  const queue = ballotQueueQuery.data;
  const nextCvrId = nextCvrIdQuery.data;
  const initialQueueIndex = nextCvrId
    ? Math.max(0, queue.indexOf(nextCvrId))
    : 0;

  return (
    <HostBallotAdjudicationScreen
      queue={queue}
      initialQueueIndex={initialQueueIndex}
      escalatedOnly={escalatedOnly}
    />
  );
}

function HostBallotAdjudicationScreen({
  queue,
  initialQueueIndex,
  escalatedOnly,
}: {
  queue: Id[];
  initialQueueIndex: number;
  escalatedOnly: boolean;
}): JSX.Element {
  const history = useHistory();
  const [queueIndex, setQueueIndex] = useState(initialQueueIndex);
  const [claimError, setClaimError] = useState<AdjudicationError | null>(null);
  const [isClaimInFlight, setIsClaimInFlight] = useState(true);
  const [ballotData, setBallotData] = useState<BallotAdjudicationData | null>(
    null
  );
  const currentCvrId = queue[queueIndex];
  const apiClient = useApiClient();
  const { mutateAsync: claimAndLoadMutation } =
    claimAndLoadBallot.useMutation();
  const { mutateAsync: releaseClaimMutation } =
    releaseBallotAdjudicationClaim.useMutation();
  const claimedCvrIdRef = useRef<Id | null>(null);

  // Release the previous claim (if any) and then claim+load the
  // next ballot in a single round trip. Returns whether the claim succeeded
  // and updates ballot data state on success. The previous ballot stays
  // visible until the new data lands (we set ballotData only after success).
  async function claimAndRelease(nextCvrId?: Id): Promise<boolean> {
    const prevCvrId = claimedCvrIdRef.current;
    if (prevCvrId && prevCvrId !== nextCvrId) {
      claimedCvrIdRef.current = null;
      try {
        await releaseClaimMutation({ cvrId: prevCvrId });
      } catch {
        // Best-effort release
      }
    }
    if (!nextCvrId) {
      return true;
    }
    try {
      const result = await claimAndLoadMutation({ cvrId: nextCvrId });
      if (result.isErr()) {
        const error = result.err();
        if (error.type === 'claim-failed') {
          // Another station owns this ballot. Hand the renderer an empty
          // placeholder so the claimed-by-another overlay draws cleanly,
          // without carrying over the previous ballot's contests/derived
          // state.
          setBallotData({
            cvrId: nextCvrId,
            contests: [],
            tag: { isBlankBallot: false, hasCrossoverVote: false },
            isResolved: false,
            isEscalated: false,
            adjudicatedContests: [],
          });
        } else {
          // Non-recoverable error (e.g. host disconnect). Clear ballot data
          // so the parent routes to the "Unable to load ballot" screen.
          setBallotData(null);
        }
        setClaimError(error);
        return false;
      }
      const value = result.ok();
      if (value) {
        claimedCvrIdRef.current = value.cvrId;
        setBallotData(value.data);
        setClaimError(null);
        return true;
      }
      // @coverage-defer
      // Host returned ok(undefined) — no ballot. Treat as a failed claim
      // so the caller can navigate away.
      return false;
    } catch {
      // @coverage-defer
      return false;
    }
  }

  // Claim+load the initial ballot on mount, release on unmount
  useEffect(() => {
    // @coverage-defer
    if (currentCvrId) {
      // @coverage-defer
      claimAndRelease(currentCvrId)
        .catch(() => setClaimError({ type: 'claim-failed' }))
        .finally(() => setIsClaimInFlight(false));
    } else {
      setIsClaimInFlight(false);
    }
    return () => {
      // @coverage-defer
      claimAndRelease().catch(() => {});
    };
    // oxlint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  // @coverage-exclude: empty queue redirect
  if (!currentCvrId) {
    history.push(routerPaths.adjudication);
    return (
      <Screen>
        <Main flexRow>
          <Loading isFullscreen />
        </Main>
      </Screen>
    );
  }

  async function navigateTo(nextIndex: number): Promise<void> {
    setIsClaimInFlight(true);
    try {
      const nextId = queue[nextIndex];
      await claimAndRelease(nextId);
      setQueueIndex(nextIndex);
    } finally {
      setIsClaimInFlight(false);
    }
  }

  const isLastInQueue = queueIndex >= queue.length - 1;

  // Skip moves forward by exactly one position in the queue, regardless of
  // whether the next ballot is claimed by another machine.
  async function navigateSkip(): Promise<void> {
    setIsClaimInFlight(true);
    try {
      // @coverage-defer
      if (isLastInQueue) {
        await claimAndRelease();
        history.push(routerPaths.adjudication);
        return;
      }
      await navigateTo(queueIndex + 1);
    } finally {
      setIsClaimInFlight(false);
    }
  }

  async function navigateAcceptNext(): Promise<void> {
    setIsClaimInFlight(true);
    try {
      const nextCvrId = await apiClient.getNextCvrIdForBallotAdjudication(
        escalatedOnly
          ? { afterCvrId: currentCvrId, escalatedOnly: true }
          : { afterCvrId: currentCvrId }
      );
      const nextIndex = nextCvrId ? queue.indexOf(nextCvrId) : -1;
      if (nextIndex < 0) {
        // No ballot left, or the next one isn't in our cached queue drop back to the landing screen
        await claimAndRelease();
        history.push(routerPaths.adjudication);
        return;
      }
      await navigateTo(nextIndex);
    } finally {
      setIsClaimInFlight(false);
    }
  }

  async function navigateExit(): Promise<void> {
    setIsClaimInFlight(true);
    try {
      await claimAndRelease();
      history.push(routerPaths.adjudication);
    } finally {
      setIsClaimInFlight(false);
    }
  }

  // The current ballot is held by another machine when our atomic claim+load
  // came back `claim-failed`. The host always claims before displaying, so this
  // mutation result is the authoritative claim status for the shown ballot.
  const isClaimed = claimError?.type === 'claim-failed';
  const statusText = `Ballot ${format.count(queueIndex + 1)} of ${format.count(
    queue.length
  )}`;

  return (
    <HostBallotAdjudicationScreenDataLoader
      cvrId={currentCvrId}
      ballotData={ballotData}
      statusText={statusText}
      isClaimed={isClaimed}
      isClaimInFlight={isClaimInFlight}
      isLastBallot={isLastInQueue}
      onAcceptDone={navigateAcceptNext}
      onSkip={navigateSkip}
      onBack={queueIndex > 0 ? () => navigateTo(queueIndex - 1) : undefined}
      onExit={navigateExit}
    />
  );
}

function HostBallotAdjudicationScreenDataLoader({
  cvrId,
  ballotData,
  onExit,
  isClaimInFlight,
  isClaimed,
  ...rest
}: {
  cvrId: Id;
  ballotData: BallotAdjudicationData | null;
  statusText: string;
  isClaimed: boolean;
  isClaimInFlight: boolean;
  isLastBallot: boolean;
  onAcceptDone: () => void;
  onSkip: () => void;
  onBack?: () => void;
  onExit: () => void;
}): JSX.Element {
  const ballotImagesQuery = getBallotImages.useQuery({ cvrId });
  const writeInCandidatesQuery = getWriteInCandidates.usePollingQuery(
    ballotData
      ? { contestIds: ballotData.contests.map((c) => c.contestId) }
      : undefined,
    { enabled: !!ballotData }
  );
  const systemSettingsQuery = getSystemSettings.useQuery();

  const { mutateAsync: adjudicateCvrMutation } = adjudicateCvr.useMutation();
  const [saveError, setSaveError] = useState(false);

  // @coverage-defer
  if (saveError) {
    return (
      <Screen>
        <Main centerChild>
          <P>Error saving adjudication. Please try again.</P>
          <Button onPress={onExit}>Exit</Button>
        </Main>
      </Screen>
    );
  }

  // Claiming has settled (no longer in flight) but produced neither this
  // machine's ballot data nor a claimed-by-another overlay — i.e. the
  // claim+load request failed. Surface an error with a way out instead of
  // spinning on Loading forever.
  if (!isClaimInFlight && !isClaimed && !ballotData) {
    return (
      <Screen>
        <Main centerChild>
          <P>Unable to load ballot. Please try again.</P>
          <Button onPress={onExit}>Exit</Button>
        </Main>
      </Screen>
    );
  }

  // Still resolving: the initial claim is in flight, or the auxiliary queries
  // (images / write-ins / settings) haven't landed yet.
  if (
    !ballotImagesQuery.isSuccess ||
    !writeInCandidatesQuery.isSuccess ||
    !systemSettingsQuery.isSuccess ||
    (!isClaimed && !ballotData)
  ) {
    return (
      <Screen>
        <Main flexRow>
          <Loading isFullscreen />
        </Main>
      </Screen>
    );
  }

  const adjudicationData = assertDefined(ballotData);

  return (
    <BallotAdjudicationScreen
      // Use the query's cvrId as key/prop so the screen unmounts/remounts
      // with the new data coming in. With the prop as the key, the component
      // unmounts when the key changes, but the ballot data hasn't yet loaded,
      // so there is a render where the cvrId shown on the screen to the user
      // doesn't match the ballot data (since we use keepPreviousData=true on
      // the query to avoid the Loading screen from flickering in between each ballot)
      key={cvrId}
      cvrId={cvrId}
      ballotAdjudicationData={adjudicationData}
      ballotImages={ballotImagesQuery.data}
      writeInCandidates={writeInCandidatesQuery.data}
      systemSettings={systemSettingsQuery.data}
      isClaimed={isClaimed}
      isClaimInFlight={isClaimInFlight}
      onAccept={async (input) => {
        const result = await adjudicateCvrMutation(input);
        // @coverage-defer
        if (result.isErr()) setSaveError(true);
      }}
      onExit={onExit}
      {...rest}
    />
  );
}

export interface BallotAdjudicationScreenProps {
  cvrId: Id;
  ballotAdjudicationData: BallotAdjudicationData;
  ballotImages: BallotImages;
  writeInCandidates: WriteInCandidateRecord[];
  systemSettings: SystemSettings;
  statusText?: string;
  isClaimed?: boolean;
  isClaimInFlight?: boolean;
  isLastBallot?: boolean;
  onAccept: (input: {
    cvrId: Id;
    contests: AdjudicatedCvrContest[];
  }) => Promise<void>;
  onAcceptDone: () => void;
  onSkip?: () => void;
  onEscalate?: () => void;
  onBack?: () => void;
  onExit: () => void;
}

export function BallotAdjudicationScreen(
  props: BallotAdjudicationScreenProps
): JSX.Element {
  const { electionDefinition } = useContext(AppContext);
  const { election } = assertDefined(electionDefinition);
  const {
    cvrId,
    ballotAdjudicationData,
    ballotImages,
    systemSettings,
    writeInCandidates,
    isClaimed,
  } = props;
  const [selectedContestId, setSelectedContestId] = useState<ContestId | null>(
    null
  );
  const [lastOpenedContestId, setLastOpenedContestId] = useState<ContestId>();

  const adjudicatedContestsBaseline = new Map(
    ballotAdjudicationData.adjudicatedContests.map((c) => [c.contestId, c])
  );
  const [adjudicatedContests, setAdjudicatedContests] =
    useState<AdjudicatedContests>(adjudicatedContestsBaseline);

  const contestItems = contestListItems(
    ballotImages,
    ballotAdjudicationData.contests,
    adjudicatedContests,
    election
  );
  const votesAfterAdjudication = adjudicatedVotes(
    election,
    contestItems,
    adjudicatedContests
  );
  const selectedStraightPartyIdAfterAdjudication = selectedStraightPartyId(
    election,
    votesAfterAdjudication
  );

  if (selectedContestId && !isClaimed) {
    return (
      <ContestAdjudicationScreen
        areWriteInCandidatesQualified={
          systemSettings.areWriteInCandidatesQualified ?? false
        }
        cvrId={cvrId}
        onClose={() => setSelectedContestId(null)}
        contestAdjudicationData={find(
          ballotAdjudicationData.contests,
          (c) => c.contestId === selectedContestId
        )}
        adjudicatedOptions={
          adjudicatedContests.get(selectedContestId)
            ?.adjudicatedContestOptionById
        }
        ballotImages={ballotImages}
        writeInCandidates={writeInCandidates.filter(
          (c) => c.contestId === selectedContestId
        )}
        newWriteInNamesFromOtherContests={newWriteInNamesFromOtherContests(
          adjudicatedContests,
          writeInCandidates,
          selectedContestId
        )}
        onConfirmContest={(input) => {
          setAdjudicatedContests((prev) =>
            new Map(prev).set(input.contestId, input)
          );
        }}
        selectedStraightPartyId={selectedStraightPartyIdAfterAdjudication}
      />
    );
  }

  return (
    <BallotView
      adjudicatedContests={adjudicatedContests}
      haveEditsBeenMade={
        !deepEqual(adjudicatedContests, adjudicatedContestsBaseline)
      }
      onOpenContest={(contestId) => {
        setSelectedContestId(contestId);
        setLastOpenedContestId(contestId);
      }}
      lastOpenedContestId={lastOpenedContestId}
      contestItems={contestItems}
      {...props}
    />
  );
}

function BallotView({
  adjudicatedContests,
  haveEditsBeenMade,
  onOpenContest,
  lastOpenedContestId,
  contestItems,
  cvrId,
  ballotAdjudicationData,
  ballotImages,
  systemSettings,
  statusText,
  isClaimed,
  isClaimInFlight,
  isLastBallot,
  onAccept,
  onAcceptDone,
  onSkip,
  onEscalate,
  onBack,
  onExit,
}: {
  adjudicatedContests: AdjudicatedContests;
  haveEditsBeenMade: boolean;
  onOpenContest: (contestId: ContestId) => void;
  lastOpenedContestId?: ContestId;
  contestItems: ContestListItem[];
} & Omit<BallotAdjudicationScreenProps, 'writeInCandidates'>): React.ReactNode {
  const { electionDefinition } = useContext(AppContext);
  const { election } = assertDefined(electionDefinition);
  const { tag: cvrTag } = ballotAdjudicationData;
  const firstUnresolvedContest =
    cvrTag.isBlankBallot || cvrTag.hasCrossoverVote
      ? undefined
      : contestItems.find((contest) => !contest.isResolved);
  const focusedContest =
    firstUnresolvedContest ??
    contestItems.find((item) => item.contest.id === lastOpenedContestId);

  const visibleContestItems =
    systemSettings.limitAdminAdjudicationToFlaggedContests
      ? contestItems.filter((item) =>
          isContestFlaggedForAdjudication(
            item,
            cvrTag,
            systemSettings.adminAdjudicationReasons
          )
        )
      : contestItems;

  const [showConfirmModal, setShowConfirmModal] = useState(false);
  const [pendingDiscard, setPendingDiscard] = useState<{
    action: () => void;
  } | null>(null);
  const [pendingEscalate, setPendingEscalate] = useState<{
    action: () => void;
  } | null>(null);
  const [hoveredContestId, setHoveredContestId] = useState<ContestId | null>(
    null
  );
  const [selectedSide, setSelectedSide] = useState<Side>(
    focusedContest?.side ?? 'front'
  );

  function onNavigation(action: () => void): () => void {
    return () => {
      if (haveEditsBeenMade) {
        setPendingDiscard({ action });
      } else {
        action();
      }
    };
  }
  const onSkipGuarded = onSkip && onNavigation(onSkip);
  const onBackGuarded = onBack && onNavigation(onBack);
  const onExitGuarded = onNavigation(onExit);

  const { front, back } = ballotImages;
  const visibleImage = selectedSide === 'front' ? front : back;

  const showUndervoteStatus = systemSettings.adminAdjudicationReasons.includes(
    AdjudicationReason.Undervote
  );

  const allContestAdjudicationsResolved =
    contestItems.every((contest) => contest.isResolved) ||
    (cvrTag.isBlankBallot &&
      contestItems.every(
        (contest) =>
          contest.isResolved ||
          (contest.adjudicationData.tag &&
            isContestTagOnlyUndervote(contest.adjudicationData.tag))
      ));

  const hasUnresolvedWriteIns = contestItems.some((contest) => {
    const { tag } = contest.adjudicationData;
    return !contest.isResolved && (tag?.hasWriteIn || tag?.hasUnmarkedWriteIn);
  });

  function onAcceptAndNext(): void {
    if (!allContestAdjudicationsResolved) {
      setShowConfirmModal(true);
      return;
    }
    void confirmAcceptAndNext();
  }

  async function confirmAcceptAndNext(): Promise<void> {
    setShowConfirmModal(false);
    try {
      await onAccept({
        cvrId,
        contests: [...adjudicatedContests.values()],
      });
      onAcceptDone();
    } catch {
      // Handled by caller
    }
  }

  const crossoverVoteStatus = deriveCrossoverVoteStatus(
    election,
    contestItems,
    adjudicatedContests,
    cvrTag.hasCrossoverVote,
    ballotAdjudicationData.isResolved
  );

  const hoveredContestBounds = (() => {
    if (hoveredContestId && visibleImage.type === 'hmpb') {
      return visibleImage.layout.contests.find(
        (c) => c.contestId === hoveredContestId
      )?.bounds;
    }
    return undefined;
  })();

  const hoveredContestHasWarning = (() => {
    if (!hoveredContestId) return false;
    const item = find(contestItems, (i) => i.contest.id === hoveredContestId);
    return (
      !item.isResolved ||
      // oxlint-disable-next-line @typescript-eslint/no-non-null-assertion
      crossoverVoteStatus.statusByContest[hoveredContestId]!.isUnresolved
    );
  })();

  return (
    <Screen>
      <Main flexRow>
        <BallotPanel>
          {!visibleImage.imageUrl ? (
            // @coverage-defer
            <UnableToLoadImageCallout />
          ) : (
            <BallotStaticImageViewer
              ballotBounds={visibleImage.ballotCoordinates}
              highlight={
                hoveredContestBounds && {
                  bounds: hoveredContestBounds,
                  variant: hoveredContestHasWarning ? 'warning' : 'primary',
                }
              }
              imageUrl={visibleImage.imageUrl}
            />
          )}
        </BallotPanel>
        <AdjudicationPanel>
          <PanelHeader>
            <BallotInfo>
              <BallotInfoText>
                Ballot ID: {cvrId.substring(0, 4)}
              </BallotInfoText>
            </BallotInfo>
            <Button
              fill="outlined"
              color="inverseNeutral"
              icon="X"
              onPress={onExitGuarded}
              style={{ padding: '0.3rem .75rem', fontSize: '.8rem' }}
            >
              Exit
            </Button>
          </PanelHeader>
          {ballotAdjudicationData.isEscalated && (
            <EscalatedBanner>
              <Icons.Flag color="warning" /> Escalated for election manager
              review
            </EscalatedBanner>
          )}
          {isClaimed ? (
            <ClaimedBallotOverlay>
              <P>
                This ballot is currently being adjudicated by another machine.
              </P>
            </ClaimedBallotOverlay>
          ) : (
            <AdjudicationContestList
              key={cvrId}
              adjudicatedContests={adjudicatedContests}
              scrollToContestId={focusedContest?.contest.id}
              contestItems={visibleContestItems}
              cvrTag={cvrTag}
              election={election}
              isBallotResolved={ballotAdjudicationData.isResolved}
              onHover={(contestId) => setHoveredContestId(contestId)}
              onSelect={onOpenContest}
              onSelectSide={setSelectedSide}
              selectedSide={selectedSide}
              showUndervoteStatus={showUndervoteStatus}
              crossoverVoteStatus={crossoverVoteStatus}
            />
          )}
          <PanelFooter>
            {statusText && <SmallText>{statusText}</SmallText>}
            <FooterNav>
              {isClaimed ? (
                <React.Fragment>
                  {onSkipGuarded && (
                    <PrimaryNavButton
                      onPress={onSkipGuarded}
                      disabled={isClaimInFlight}
                      // @coverage-defer
                      rightIcon={isLastBallot ? 'Done' : 'Next'}
                      variant="primary"
                    >
                      {/* @coverage-defer */}
                      {isLastBallot ? 'Done' : 'Next'}
                    </PrimaryNavButton>
                  )}
                  {onBackGuarded && (
                    <SecondaryNavButton
                      icon="Previous"
                      onPress={onBackGuarded}
                      disabled={isClaimInFlight}
                    >
                      Back
                    </SecondaryNavButton>
                  )}
                </React.Fragment>
              ) : (
                <React.Fragment>
                  <PrimaryNavButton
                    icon="Done"
                    onPress={onAcceptAndNext}
                    disabled={hasUnresolvedWriteIns || isClaimInFlight}
                    variant={
                      allContestAdjudicationsResolved ? 'primary' : 'neutral'
                    }
                  >
                    Accept
                  </PrimaryNavButton>
                  {onEscalate && (
                    <EscalateNavButton
                      onPress={() => setPendingEscalate({ action: onEscalate })}
                      icon="Flag"
                      disabled={isClaimInFlight}
                    >
                      Escalate
                    </EscalateNavButton>
                  )}
                  {onSkipGuarded && (
                    <SecondaryNavButton
                      onPress={onSkipGuarded}
                      rightIcon="Next"
                      disabled={isClaimInFlight}
                    >
                      Skip
                    </SecondaryNavButton>
                  )}
                  {onBackGuarded && (
                    <SecondaryNavButton
                      icon="Previous"
                      onPress={onBackGuarded}
                      disabled={isClaimInFlight}
                    >
                      Back
                    </SecondaryNavButton>
                  )}
                </React.Fragment>
              )}
            </FooterNav>
          </PanelFooter>
        </AdjudicationPanel>
      </Main>
      {showConfirmModal && (
        <Modal
          title="Incomplete Adjudication"
          content="Not all contests on this ballot have been adjudicated. Are you sure you want to accept and continue?"
          actions={
            <ModalActions>
              <Button
                variant="neutral"
                onPress={() => setShowConfirmModal(false)}
              >
                Back
              </Button>
              <Button variant="danger" onPress={confirmAcceptAndNext}>
                Accept Anyway
              </Button>
            </ModalActions>
          }
        />
      )}
      {pendingEscalate && (
        <Modal
          title="Escalate Ballot"
          content={
            <React.Fragment>
              <P>
                Are you sure you want to escalate this ballot for election
                manager review?
              </P>
              {haveEditsBeenMade && (
                <P>
                  Your unsaved adjudications for this ballot will be discarded.
                </P>
              )}
            </React.Fragment>
          }
          actions={
            <ModalActions>
              <Button
                variant="neutral"
                onPress={() => setPendingEscalate(null)}
              >
                Cancel
              </Button>
              <Button
                variant="warning"
                icon="Flag"
                onPress={() => {
                  const { action } = pendingEscalate;
                  setPendingEscalate(null);
                  action();
                }}
              >
                Escalate
              </Button>
            </ModalActions>
          }
        />
      )}
      {pendingDiscard && (
        <DiscardChangesModal
          onBack={() => setPendingDiscard(null)}
          onDiscard={() => {
            const { action } = pendingDiscard;
            setPendingDiscard(null);
            action();
          }}
        />
      )}
    </Screen>
  );
}
