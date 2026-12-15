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
import { UncountedSheetsNotice } from '../components/uncounted_sheets_notice.tsx';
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
  uncountedSheetCount: number;
  isFromManualPause: boolean;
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
  uncountedSheetCount,
  isFromManualPause,
}: Props): JSX.Element | null {
  const { electionDefinition } = useContext(AppContext);
  assert(electionDefinition);

  const systemSettingsQuery = getSystemSettings.useQuery();
  const getSheetForReviewQuery = getSheetForReview.useQuery(sheetId);
  const acceptSheetMutation = acceptSheet.useMutation();
  const rejectSheetMutation = rejectSheet.useMutation();
  const isSheetActionDisabled =
    acceptSheetMutation.isLoading ||
    rejectSheetMutation.isLoading ||
    getSheetForReviewQuery.isPreviousData ||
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
      <React.Fragment>
        <P>
          This ballot was not tabulated because there was a problem reading the
          ballot.
        </P>
        <P>
          Remove the ballot and reload it into the scanner to try again. If the
          error persists, remove the ballot for manual adjudication.
        </P>
      </React.Fragment>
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
              <React.Fragment>
                <P>
                  This ballot was not tabulated because the scanner needs to be
                  cleaned.
                </P>
                <P>Clean the scanner before continuing to scan ballots.</P>
              </React.Fragment>
            ),
            allowBallotDuplication: false,
          };

        case 'invalid_scale':
          return {
            header: 'Invalid Scale',
            body: (
              <React.Fragment>
                <P>This ballot was printed at an invalid scale.</P>
                <P>Ballots must be printed full-scale.</P>
              </React.Fragment>
            ),
            allowBallotDuplication: false,
          };

        case 'invalid_test_mode':
          return isTestMode
            ? {
                header: 'Official Ballot',
                body: (
                  <React.Fragment>
                    <P>
                      This ballot was not tabulated because it is an official
                      ballot but the scanner is in test ballot mode.
                    </P>
                    <P>Remove the ballot before continuing.</P>
                  </React.Fragment>
                ),
                allowBallotDuplication: false,
              }
            : {
                header: 'Test Ballot',
                body: (
                  <React.Fragment>
                    <P>
                      This ballot was not tabulated because it is a test ballot
                      but the scanner is in official ballot mode.
                    </P>
                    <P>Remove the ballot before continuing.</P>
                  </React.Fragment>
                ),
                allowBallotDuplication: false,
              };

        case 'invalid_ballot_hash':
          return {
            header: 'Wrong Election',
            body: (
              <React.Fragment>
                <P>
                  This ballot was not tabulated because it does not match the
                  election this scanner is configured for.
                </P>
                <H6>Ballot Election ID</H6>
                <P>{formatBallotHash(reason.actualBallotHash)}</P>
                <H6>Scanner Election ID</H6>
                <P>{formatBallotHash(electionDefinition.ballotHash)}</P>
                <br />
                <P>Remove the ballot before continuing.</P>
              </React.Fragment>
            ),
            allowBallotDuplication: false,
          };

        case 'invalid_precinct':
          return {
            header: 'Wrong Precinct',
            body: (
              <React.Fragment>
                <P>
                  This ballot was not tabulated because the scanner is
                  configured for a polling place that does not include the
                  ballot&apos;s precinct.
                </P>
                <P>Remove the ballot before continuing.</P>
              </React.Fragment>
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
            This ballot was not tabulated because votes were detected in
            contests for more than one party. If tabulated, those votes will not
            be counted.
          </P>
        ),
        allowBallotDuplication: true,
      };
    }

    if (reasons.some((r) => r.type === AdjudicationReason.Overvote)) {
      return {
        header: 'Overvote',
        body: (
          <P>This ballot was not tabulated because an overvote was detected.</P>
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
          <P>This ballot was not tabulated because no marks were detected.</P>
        ),
        allowBallotDuplication: true,
      };
    }

    if (reasons.some((r) => r.type === AdjudicationReason.Undervote)) {
      return {
        header: 'Undervote',
        body: (
          <P>
            This ballot was not tabulated because an undervote was detected.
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
        body: (
          <P>
            This ballot was not tabulated because a marginal mark was detected.
            Marginal marks are not counted as votes.
          </P>
        ),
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
            reviewSheetCount > 1 &&
            `${format.count(reviewSheetCount - 1)} more ${
              reviewSheetCount === 2 ? 'ballot' : 'ballots'
            } to review`
          )}
        </ReviewQueueStatus>
      </AdjudicationHeader>
      <Main flexRow>
        <AdjudicationExplanation>
          <H2>{ejectInfo.header}</H2>
          {isFromManualPause && (
            <P>
              Scanning was paused, but the scanner had already fed this ballot.
            </P>
          )}
          {ejectInfo.body}
          {sheetsAboveCount > 0 && (
            <P>
              {`The ballot is under the top ${
                sheetsAboveCount === 1
                  ? 'sheet'
                  : `${format.count(sheetsAboveCount)} sheets`
              } in the output tray.`}
            </P>
          )}
          {ballotAuditId && (
            <React.Fragment>
              <H6>Imprinted ID</H6>
              <P>{ballotAuditId}</P>
            </React.Fragment>
          )}
          {uncountedSheetCount > 0 && (
            <UncountedSheetsNotice count={uncountedSheetCount} />
          )}
          {ejectInfo.allowBallotDuplication ? (
            <React.Fragment>
              <P>
                Remove the ballot for manual adjudication or choose to tabulate
                it anyway.
              </P>
              <P>
                <Button
                  variant="primary"
                  onPress={() => rejectSheetMutation.mutate()}
                  disabled={isSheetActionDisabled}
                  style={{ width: '100%', marginTop: '0.5rem' }}
                >
                  Confirm Ballot Removed
                </Button>
              </P>
              <P>
                <Button
                  variant="primary"
                  onPress={() => acceptSheetMutation.mutate()}
                  disabled={isSheetActionDisabled}
                  style={{ width: '100%' }}
                >
                  Tabulate Ballot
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
              Confirm Ballot Removed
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
