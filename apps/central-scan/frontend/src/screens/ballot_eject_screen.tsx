import {
  AdjudicationReason,
  type ContestId,
  formatBallotHash,
  type Id,
  mapSheet,
} from '@votingworks/types';
import { assert, throwIllegalValue } from '@votingworks/basics';
import { format } from '@votingworks/utils';
import {
  BallotImage,
  type BallotImageHighlight,
  Button,
  Font,
  H1,
  H2,
  H6,
  Icons,
  Main,
  P,
  Screen,
  styled,
} from '@votingworks/ui';
import React, { useContext } from 'react';
import { AppContext } from '../contexts/app_context.ts';
import { Header } from '../navigation_screen.tsx';
import {
  acceptSheet,
  getSheetForReview,
  getSystemSettings,
  rejectSheet,
} from '../api.ts';

const AdjudicationHeader = styled(Header)`
  position: static;
  background: ${(p) => p.theme.colors.inverseBackground};
  color: ${(p) => p.theme.colors.onInverse};
  border: none;
`;

const ReviewQueueStatus = styled.span`
  font-weight: ${(p) => p.theme.sizes.fontWeight.semiBold};
`;

const NoWrap = styled.span`
  white-space: nowrap;
`;

const AdjudicationExplanation = styled.div`
  padding: 1rem;
  flex: 1;
  overflow-y: auto;

  button {
    white-space: nowrap;
  }
`;

const BallotImagesContainer = styled.div`
  background: ${(p) => p.theme.colors.containerHigh};
  padding: 1rem;
  gap: 1em;
  display: flex;
  flex: 3;
`;

interface Props {
  isTestMode: boolean;
  sheetId: Id;
  sheetsAboveCount: number;
  reviewSheetCount: number;
  isScanningRemainingSheets: boolean;
  doubleFed: boolean;
}

interface EjectInformation {
  header: string;
  body: React.ReactNode;
  allowBallotDuplication: boolean;
  highlightedContestIds?: Set<ContestId>;
}

export function BallotEjectScreen({
  isTestMode,
  sheetId,
  sheetsAboveCount,
  reviewSheetCount,
  isScanningRemainingSheets,
  doubleFed,
}: Props): JSX.Element | null {
  const { electionDefinition } = useContext(AppContext);
  assert(electionDefinition);

  const systemSettingsQuery = getSystemSettings.useQuery();
  const getSheetForReviewQuery = getSheetForReview.useQuery(sheetId);
  const acceptSheetMutation = acceptSheet.useMutation();
  const rejectSheetMutation = rejectSheet.useMutation();
  const isShowingReviewedSheet = getSheetForReviewQuery.isPreviousData;
  const isSheetActionDisabled =
    acceptSheetMutation.isLoading ||
    rejectSheetMutation.isLoading ||
    isShowingReviewedSheet ||
    isScanningRemainingSheets;

  if (!getSheetForReviewQuery.isSuccess || !systemSettingsQuery.isSuccess) {
    return null;
  }

  const { disallowCastingOvervotes } = systemSettingsQuery.data;
  const { sheetInterpretation, images, ballotAuditId } =
    getSheetForReviewQuery.data;

  const unreadableEjectInfo: EjectInformation = {
    header: 'Unreadable',
    body: (
      <P>
        Remove this sheet and rescan it to try again. If it is still unreadable,
        set it aside for duplication.
      </P>
    ),
    allowBallotDuplication: false,
  };

  // We handle both NeedsReviewSheet and InvalidSheet interpretations,
  // since both need adjudication on the central scanner.
  // (The distinction is for the precinct scanner, which rejects
  // InvalidSheet and allows voter review for NeedsReviewSheet)
  const ejectInfo: EjectInformation = (() => {
    if (sheetInterpretation.type === 'InvalidSheet') {
      const { reason } = sheetInterpretation;
      switch (reason.type) {
        case 'vertical_streaks_detected':
          return {
            header: 'Streak Detected',
            body: (
              <P>Remove this sheet and clean the scanner, then rescan it.</P>
            ),
            allowBallotDuplication: false,
          };

        case 'invalid_scale':
          return {
            header: 'Invalid Scale',
            body: (
              <P>
                This sheet was not printed at full scale. Remove it and set it
                aside for duplication.
              </P>
            ),
            allowBallotDuplication: false,
          };

        case 'invalid_test_mode':
          return isTestMode
            ? {
                header: 'Official Ballot',
                body: (
                  <P>The scanner is in test ballot mode. Remove this sheet.</P>
                ),
                allowBallotDuplication: false,
              }
            : {
                header: 'Test Ballot',
                body: (
                  <P>
                    The scanner is in official ballot mode. Remove this sheet.
                  </P>
                ),
                allowBallotDuplication: false,
              };

        case 'invalid_ballot_hash':
          return {
            header: 'Wrong Election',
            body: (
              <React.Fragment>
                <P>This sheet is from a different election. Remove it.</P>
                <H6>Ballot Election ID</H6>
                <P>{formatBallotHash(reason.actualBallotHash)}</P>
                <H6>Scanner Election ID</H6>
                <P>{formatBallotHash(electionDefinition.ballotHash)}</P>
              </React.Fragment>
            ),
            allowBallotDuplication: false,
          };

        case 'invalid_precinct':
          return {
            header: 'Wrong Precinct',
            body: (
              <P>
                This sheet&apos;s precinct is not in this scanner&apos;s polling
                place. Remove it.
              </P>
            ),
            allowBallotDuplication: false,
          };

        case 'unreadable':
        case 'unknown':
          return unreadableEjectInfo;

        default:
          throwIllegalValue(reason);
      }
    }

    assert(sheetInterpretation.type === 'NeedsReviewSheet');
    const { reasons } = sheetInterpretation;

    if (reasons.some((r) => r.type === AdjudicationReason.CrossoverVoting)) {
      return {
        header: 'Crossover Voting',
        body: (
          <P>
            Votes were detected in contests for more than one party. If
            tabulated, those votes will not be counted.
          </P>
        ),
        allowBallotDuplication: true,
      };
    }

    if (reasons.some((r) => r.type === AdjudicationReason.Overvote)) {
      return {
        header: 'Overvote',
        body: disallowCastingOvervotes ? (
          <P>
            Overvotes cannot be tabulated in this election. Remove this sheet.
          </P>
        ) : (
          <P>If tabulated, votes in overvoted contests will not be counted.</P>
        ),
        allowBallotDuplication: !disallowCastingOvervotes,
        highlightedContestIds: new Set(
          reasons
            .filter((reason) => reason.type === AdjudicationReason.Overvote)
            .map((reason) => reason.contestId)
        ),
      };
    }

    if (reasons.some((r) => r.type === AdjudicationReason.BlankBallot)) {
      return {
        header: 'Blank Ballot',
        body: (
          <P>
            No marks were detected. If tabulated, no votes will be counted from
            this sheet.
          </P>
        ),
        allowBallotDuplication: true,
      };
    }

    if (reasons.some((r) => r.type === AdjudicationReason.Undervote)) {
      return {
        header: 'Undervote',
        body: (
          <P>
            If tabulated, all votes marked in undervoted contests will be
            counted.
          </P>
        ),
        allowBallotDuplication: true,
        highlightedContestIds: new Set(
          reasons
            .filter((reason) => reason.type === AdjudicationReason.Undervote)
            .map((reason) => reason.contestId)
        ),
      };
    }

    if (reasons.some((r) => r.type === AdjudicationReason.MarginalMark)) {
      return {
        header: 'Marginal Mark',
        body: <P>If tabulated, marginal marks will not be counted as votes.</P>,
        allowBallotDuplication: true,
        highlightedContestIds: new Set(
          reasons
            .filter((reason) => reason.type === AdjudicationReason.MarginalMark)
            .map((reason) => reason.contestId)
        ),
      };
    }

    // @coverage-defer
    return unreadableEjectInfo;
  })();

  return (
    <Screen>
      <AdjudicationHeader>
        <H1>
          <Icons.Warning /> Ballot Not Counted
        </H1>
        <ReviewQueueStatus>
          {isScanningRemainingSheets ? (
            <React.Fragment>
              <Icons.Loading /> Scanning remaining sheets…
            </React.Fragment>
          ) : (
            !isShowingReviewedSheet &&
            reviewSheetCount > 1 &&
            `${format.count(reviewSheetCount - 1)} more ${
              reviewSheetCount === 2 ? 'sheet' : 'sheets'
            } to review`
          )}
        </ReviewQueueStatus>
      </AdjudicationHeader>
      <Main flexRow>
        <AdjudicationExplanation>
          <H2>{ejectInfo.header}</H2>
          {isScanningRemainingSheets && <P>Wait for the scanner to finish.</P>}
          {!isScanningRemainingSheets &&
            !isShowingReviewedSheet &&
            sheetsAboveCount > 0 && (
              <P>
                This sheet is{' '}
                <Font weight="bold">
                  under the top{' '}
                  <NoWrap>
                    {sheetsAboveCount === 1
                      ? 'sheet'
                      : `${format.count(sheetsAboveCount)} sheets`}
                  </NoWrap>
                </Font>{' '}
                in the output tray.
              </P>
            )}
          {!isScanningRemainingSheets && doubleFed && (
            <P>
              The scanner is holding double-fed sheets in its output rollers.
              Leave them there until review is done.
            </P>
          )}
          {ejectInfo.body}
          {ballotAuditId && (
            <React.Fragment>
              <H6>Imprinted ID</H6>
              <P>{ballotAuditId}</P>
            </React.Fragment>
          )}
          {ejectInfo.allowBallotDuplication ? (
            <React.Fragment>
              <P>
                Remove this sheet for manual adjudication, or tabulate it as is.
              </P>
              <P>
                <Button
                  variant="primary"
                  onPress={() => rejectSheetMutation.mutate()}
                  disabled={isSheetActionDisabled}
                  style={{ width: '100%', marginTop: '0.5rem' }}
                >
                  Confirm Sheet Removed
                </Button>
              </P>
              <P>
                <Button
                  variant="primary"
                  onPress={() => acceptSheetMutation.mutate()}
                  disabled={isSheetActionDisabled}
                  style={{ width: '100%' }}
                >
                  Tabulate Sheet
                </Button>
              </P>
            </React.Fragment>
          ) : (
            <Button
              variant="primary"
              onPress={() => rejectSheetMutation.mutate()}
              disabled={isSheetActionDisabled}
              style={{ marginTop: '0.5rem', width: '100%' }}
            >
              Confirm Sheet Removed
            </Button>
          )}
        </AdjudicationExplanation>
        <BallotImagesContainer>
          {mapSheet(images, (pageImage, side) => {
            const highlights = pageImage.layout?.contests
              .filter((contestLayout) =>
                ejectInfo.highlightedContestIds?.has(contestLayout.contestId)
              )
              .map((contestLayout): BallotImageHighlight => ({
                bounds: contestLayout.bounds,
                variant: 'warning',
              }));

            return (
              <div
                style={{
                  flex: 1,
                  height: '100%',
                }}
                key={side}
              >
                <BallotImage
                  style={{ margin: '0 auto' }}
                  imageUrl={pageImage.imageUrl}
                  ballotBounds={pageImage.ballotBounds}
                  highlights={highlights}
                />
              </div>
            );
          })}
        </BallotImagesContainer>
      </Main>
    </Screen>
  );
}
