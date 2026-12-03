import { assert, iter } from '@votingworks/basics';
import React, { useContext, useMemo, useState } from 'react';
import {
  Button,
  Callout,
  LinkButton,
  P,
  Modal,
  Font,
  ScrollTable,
  SearchSelect,
  Card,
  TabPanel,
  Icons,
  styled,
} from '@votingworks/ui';

import {
  getBallotStyleGroupsForPrecinctOrSplit,
  getGroupedBallotStyles,
  isElectionManagerAuth,
} from '@votingworks/utils';
import {
  type BallotStyleGroup,
  type Election,
  getAllPrecinctsAndSplits,
  type PrecinctOrSplit,
} from '@votingworks/types';
import type {
  ManualResultsVotingMethod,
  ManualResultsIdentifier,
} from '@votingworks/admin-backend';
import { routerPaths } from '../../router_paths.ts';

import { AppContext } from '../../contexts/app_context.ts';
import { ConfirmRemoveAllManualTalliesModal } from './confirm_remove_all_manual_tallies_modal.tsx';
import {
  deleteManualResults,
  getManualResultsMetadata,
  getSystemSettings,
} from '../../api.ts';
import { ImportElectionsResultReportingFileModal } from './import_election_results_reporting_file_modal.tsx';
import {
  BallotStyleLabel,
  VotingMethodLabel,
} from './manual_tallies_shared_components.tsx';

export const ALL_MANUAL_TALLY_BALLOT_TYPES: ManualResultsVotingMethod[] = [
  'precinct',
  'absentee',
];

function getManualTallyVotingMethods(
  // @coverage-defer
  options: { isEarlyVotingEnabled?: boolean } = {}
): ManualResultsVotingMethod[] {
  return options.isEarlyVotingEnabled
    ? ['early_voting', ...ALL_MANUAL_TALLY_BALLOT_TYPES]
    : ALL_MANUAL_TALLY_BALLOT_TYPES;
}

function getAllPossibleManualTallyIdentifiers(
  election: Election,
  // @coverage-defer
  options: { isEarlyVotingEnabled?: boolean } = {}
): ManualResultsIdentifier[] {
  return getGroupedBallotStyles(election.ballotStyles).flatMap((bs) =>
    bs.precincts.flatMap((precinctId) =>
      getManualTallyVotingMethods(options).map((votingMethod) => ({
        ballotStyleGroupId: bs.id,
        precinctId,
        votingMethod,
      }))
    )
  );
}

const Container = styled(TabPanel)`
  display: flex;
  flex-direction: column;
  gap: 0.5rem;
  height: 100%;
  padding: 0.5rem 0;
`;

export const FieldName = styled.div`
  font-weight: ${(p) => p.theme.sizes.fontWeight.semiBold};
  margin-bottom: 0.5rem;
`;

const TextWithIcon = styled.span`
  display: flex;
  align-items: center;
  gap: 0.5rem;
`;

const Column = styled(ScrollTable.Column)`
  padding: 0.7rem 0.75rem;
`;

const Cell = styled(ScrollTable.Cell)`
  padding: 0.25rem 0.75rem;
`;

const FooterCell = styled(Cell)`
  padding-top: 0;
  padding-bottom: 0;
`;

const TotalCell = styled(FooterCell)`
  grid-column: 1 / 4;
  font-weight: ${(p) => p.theme.sizes.fontWeight.semiBold};
`;

const RemoveAllCell = styled(FooterCell)`
  grid-column: 4 / -1;
  justify-content: end;
`;

const EditCell = styled(Cell)`
  padding-right: 0;
`;

const RemoveCell = styled(Cell)`
  padding-left: 0;
`;

const TableButton = styled(Button)`
  padding-left: 0.5rem;
  padding-right: 0.5rem;
`;

const TableLinkButton = styled(LinkButton)`
  padding-left: 0.5rem;
  padding-right: 0.5rem;
`;

function RemoveManualTallyModal({
  identifier,
  election,
  onClose,
}: {
  identifier: ManualResultsIdentifier;
  election: Election;
  onClose: VoidFunction;
}): JSX.Element {
  const deleteManualTallyMutation = deleteManualResults.useMutation();

  function onConfirm() {
    deleteManualTallyMutation.mutate(
      {
        ballotStyleGroupId: identifier.ballotStyleGroupId,
        precinctId: identifier.precinctId,
        votingMethod: identifier.votingMethod,
      },
      { onSuccess: onClose }
    );
  }

  return (
    <Modal
      title="Remove Manual Tallies"
      content={
        <React.Fragment>
          <P>
            The selected manual tallies will be permanently deleted and removed
            from reports.
          </P>
          <P>
            <Font weight="bold">Ballot Style:</Font>{' '}
            <BallotStyleLabel
              election={election}
              ballotStyleGroupId={identifier.ballotStyleGroupId}
              precinctId={identifier.precinctId}
            />
            <br />
            <Font weight="bold">Voting Method:</Font>{' '}
            <VotingMethodLabel votingMethod={identifier.votingMethod} />
          </P>
        </React.Fragment>
      }
      actions={
        <React.Fragment>
          <Button
            icon="Delete"
            variant="danger"
            onPress={onConfirm}
            disabled={deleteManualTallyMutation.isLoading}
          >
            Remove Manual Tallies
          </Button>
          <Button
            onPress={onClose}
            disabled={deleteManualTallyMutation.isLoading}
          >
            Cancel
          </Button>
        </React.Fragment>
      }
      onOverlayClick={onClose}
    />
  );
}

interface PrecinctAndBallotStyle {
  precinctOrSplit: PrecinctOrSplit;
  ballotStyleGroup: BallotStyleGroup;
}

export function ManualTalliesTab(): JSX.Element | null {
  const { electionDefinition, auth, isOfficialResults } =
    useContext(AppContext);
  assert(electionDefinition);
  assert(isElectionManagerAuth(auth)); // TODO(auth) check permissions for adding manual tally data
  const { election } = electionDefinition;

  const getManualTallyMetadataQuery = getManualResultsMetadata.useQuery();
  const getSystemSettingsQuery = getSystemSettings.useQuery();
  const isEarlyVotingEnabled = Boolean(
    getSystemSettingsQuery.data?.enableEarlyVoting
  );

  const manualTallyMetadataRecords = useMemo(() => {
    if (!getManualTallyMetadataQuery.data) return [];

    return [...getManualTallyMetadataQuery.data].sort(
      (metadataA, metadataB) =>
        metadataA.ballotStyleGroupId.localeCompare(
          metadataB.ballotStyleGroupId
        ) ||
        metadataA.precinctId.localeCompare(metadataB.precinctId) ||
        metadataA.votingMethod.localeCompare(metadataB.votingMethod)
    );
  }, [getManualTallyMetadataQuery.data]);
  const hasManualTally = manualTallyMetadataRecords.length > 0;
  const totalNumberBallotsEntered = iter(manualTallyMetadataRecords)
    .map(({ ballotCount }) => ballotCount)
    .sum();

  const [isClearingAll, setIsClearingAll] = useState(false);

  const [manualTallyToRemove, setManualTallyToRemove] =
    useState<ManualResultsIdentifier>();

  // metadata for tallies which do not exist yet and thus could be added
  const uncreatedManualTallyMetadata = useMemo(
    () =>
      getAllPossibleManualTallyIdentifiers(election, {
        isEarlyVotingEnabled,
      }).filter(
        (identifier) =>
          !manualTallyMetadataRecords.some(
            ({ ballotStyleGroupId, precinctId, votingMethod }) =>
              ballotStyleGroupId === identifier.ballotStyleGroupId &&
              precinctId === identifier.precinctId &&
              votingMethod === identifier.votingMethod
          )
      ),
    [election, manualTallyMetadataRecords, isEarlyVotingEnabled]
  );

  const [selectedPrecinctAndBallotStyle, setSelectedPrecinctAndBallotStyle] =
    useState<PrecinctAndBallotStyle>();
  const [selectedVotingMethod, setSelectedBallotType] =
    useState<ManualResultsVotingMethod>();
  const [showUploadTalliesModal, setShowUploadTalliesModal] =
    useState<boolean>();

  const selectablePrecinctAndBallotStyles = getAllPrecinctsAndSplits(election)
    .flatMap((precinctOrSplit) =>
      getBallotStyleGroupsForPrecinctOrSplit({
        election,
        precinctOrSplit,
      }).map((ballotStyleGroup) => ({
        precinctOrSplit,
        ballotStyleGroup,
      }))
    )
    .filter(({ precinctOrSplit, ballotStyleGroup }) =>
      uncreatedManualTallyMetadata.some(
        (metadata) =>
          metadata.precinctId === precinctOrSplit.precinct.id &&
          metadata.ballotStyleGroupId === ballotStyleGroup.id
      )
    );

  const selectableVotingMethods: ManualResultsVotingMethod[] =
    selectedPrecinctAndBallotStyle
      ? getManualTallyVotingMethods({ isEarlyVotingEnabled }).filter(
          (votingMethod) =>
            uncreatedManualTallyMetadata.some(
              (metadata) =>
                metadata.ballotStyleGroupId ===
                  selectedPrecinctAndBallotStyle.ballotStyleGroup.id &&
                metadata.precinctId ===
                  selectedPrecinctAndBallotStyle.precinctOrSplit.precinct.id &&
                metadata.votingMethod === votingMethod
            )
        )
      : [];

  function handlePrecinctAndBallotStyleSelect(value?: PrecinctAndBallotStyle) {
    setSelectedPrecinctAndBallotStyle(value);
    setSelectedBallotType(undefined);
  }

  function handleBallotTypeSelect(value?: string) {
    setSelectedBallotType(value as ManualResultsVotingMethod);
  }

  function onPressUploadTallies() {
    setShowUploadTalliesModal(true);
  }

  if (
    showUploadTalliesModal &&
    selectedPrecinctAndBallotStyle &&
    selectedVotingMethod
  ) {
    return (
      <ImportElectionsResultReportingFileModal
        onClose={() => {
          setShowUploadTalliesModal(false);
        }}
        ballotStyleGroupId={selectedPrecinctAndBallotStyle.ballotStyleGroup.id}
        precinctId={selectedPrecinctAndBallotStyle.precinctOrSplit.precinct.id}
        votingMethod={selectedVotingMethod}
      />
    );
  }

  if (!getManualTallyMetadataQuery.isSuccess) {
    return null;
  }

  return (
    <Container>
      {uncreatedManualTallyMetadata.length > 0 && (
        <Card color="neutral">
          <div
            style={{
              display: 'flex',
              gap: '1rem',
              alignItems: 'end',
            }}
          >
            <div style={{ flex: 1 }}>
              <FieldName>Ballot Style</FieldName>
              <SearchSelect
                id="selectPrecinctAndBallotStyle"
                aria-label="Ballot Style"
                options={selectablePrecinctAndBallotStyles.map(
                  ({ precinctOrSplit, ballotStyleGroup }) => ({
                    label: BallotStyleLabel({
                      election,
                      ballotStyleGroupId: ballotStyleGroup.id,
                      precinctId: precinctOrSplit.precinct.id,
                    }),
                    value: { precinctOrSplit, ballotStyleGroup },
                  })
                )}
                value={selectedPrecinctAndBallotStyle}
                disabled={isOfficialResults}
                onChange={handlePrecinctAndBallotStyleSelect}
                style={{ width: '100%' }}
              />
            </div>
            <div style={{ width: '7rem' }}>
              <FieldName>Voting Method</FieldName>
              <SearchSelect
                id="selectBallotType"
                aria-label="Voting Method"
                options={selectableVotingMethods.map((votingMethod) => ({
                  label: VotingMethodLabel({ votingMethod }),
                  value: votingMethod,
                }))}
                value={selectedVotingMethod}
                onChange={handleBallotTypeSelect}
                disabled={!selectedPrecinctAndBallotStyle}
                style={{ width: '100%' }}
              />
            </div>
            <LinkButton
              disabled={
                !(selectedPrecinctAndBallotStyle && selectedVotingMethod)
              }
              icon="Add"
              variant="primary"
              to={
                selectedPrecinctAndBallotStyle &&
                selectedVotingMethod &&
                routerPaths.tallyManualForm({
                  ballotStyleGroupId:
                    selectedPrecinctAndBallotStyle.ballotStyleGroup.id,
                  precinctId:
                    selectedPrecinctAndBallotStyle.precinctOrSplit.precinct.id,
                  votingMethod: selectedVotingMethod,
                })
              }
            >
              Enter Tallies
            </LinkButton>
            <Button
              disabled={
                !(selectedPrecinctAndBallotStyle && selectedVotingMethod)
              }
              icon="Import"
              variant="secondary"
              onPress={onPressUploadTallies}
            >
              Import Results
            </Button>
          </div>
        </Card>
      )}
      {!hasManualTally && (
        <Callout color="neutral" icon="Info">
          No manual tallies entered.
        </Callout>
      )}
      {hasManualTally && (
        <ScrollTable>
          <ScrollTable.Header>
            <Column>Ballot Style</Column>
            <Column>Voting Method</Column>
            <Column width="max-content">Ballots</Column>
            <Column width="max-content" />
            <Column width="max-content" />
            <Column width="max-content" />
          </ScrollTable.Header>
          <ScrollTable.Body>
            {manualTallyMetadataRecords.map((metadata) => (
              <ScrollTable.Row
                key={`${metadata.precinctId}-${metadata.ballotStyleGroupId}-${metadata.votingMethod}`}
              >
                <Cell>
                  <BallotStyleLabel
                    election={election}
                    ballotStyleGroupId={metadata.ballotStyleGroupId}
                    precinctId={metadata.precinctId}
                  />
                </Cell>
                <Cell>
                  <VotingMethodLabel votingMethod={metadata.votingMethod} />
                </Cell>
                <Cell>{metadata.ballotCount.toLocaleString()}</Cell>
                <Cell>
                  {metadata.invalidContestCount > 0 ? (
                    <TextWithIcon>
                      <Icons.Warning color="warning" />
                      {metadata.invalidContestCount === 1
                        ? "1 contest doesn't add up"
                        : `${metadata.invalidContestCount} contests don't add up`}
                    </TextWithIcon>
                  ) : (
                    metadata.enteredContestCount < metadata.contestCount && (
                      <TextWithIcon>
                        <Icons.Info />
                        {metadata.enteredContestCount} of{' '}
                        {metadata.contestCount} contests entered
                      </TextWithIcon>
                    )
                  )}
                </Cell>
                <EditCell>
                  {metadata.firstUnresolvedContestId ? (
                    <TableLinkButton
                      icon="Next"
                      fill="transparent"
                      to={routerPaths.tallyManualFormContest({
                        ...metadata,
                        contestId: metadata.firstUnresolvedContestId,
                      })}
                      disabled={isOfficialResults}
                    >
                      Continue
                    </TableLinkButton>
                  ) : (
                    <TableLinkButton
                      icon="Edit"
                      fill="transparent"
                      to={routerPaths.tallyManualForm(metadata)}
                      disabled={isOfficialResults}
                    >
                      Edit
                    </TableLinkButton>
                  )}
                </EditCell>
                <RemoveCell>
                  <TableButton
                    icon="Delete"
                    fill="transparent"
                    onPress={() => setManualTallyToRemove(metadata)}
                    disabled={isOfficialResults}
                  >
                    Remove
                  </TableButton>
                </RemoveCell>
              </ScrollTable.Row>
            ))}
          </ScrollTable.Body>
          <ScrollTable.Footer>
            <TotalCell>
              {`Total Ballots: ${totalNumberBallotsEntered.toLocaleString()}`}
            </TotalCell>
            <RemoveAllCell>
              <TableButton
                icon="Delete"
                fill="transparent"
                onPress={() => setIsClearingAll(true)}
                disabled={isOfficialResults}
              >
                Remove All
              </TableButton>
            </RemoveAllCell>
          </ScrollTable.Footer>
        </ScrollTable>
      )}
      {isClearingAll && (
        <ConfirmRemoveAllManualTalliesModal
          onClose={() => setIsClearingAll(false)}
        />
      )}
      {manualTallyToRemove && (
        <RemoveManualTallyModal
          identifier={manualTallyToRemove}
          election={election}
          onClose={() => setManualTallyToRemove(undefined)}
        />
      )}
    </Container>
  );
}
