import React, { useEffect, useState } from 'react';
import {
  RadioGroup,
  SegmentedButton,
  NumberInput,
  Modal,
  Loading,
  getPrintJobDisplayStatus,
  PrintJobFailedModal,
  styled,
} from '@votingworks/ui';

import { format, getLanguageOptions } from '@votingworks/utils';
import {
  BallotType,
  hasSplits,
  type Id,
  LanguageCode,
  type PrintJobId,
  pollingPlaceFromElection,
  pollingPlacePrecinctIds,
} from '@votingworks/types';
import { assert, assertDefined } from '@votingworks/basics';
import {
  Column,
  Container,
  ExpandedSelect,
  Footer,
  Form,
  PrecinctSelect,
  PrintAllButton,
  PrintButton,
  ScreenWrapper,
  TitleBar,
} from '../components/index.ts';
import {
  getDeviceStatuses,
  getElectionRecord,
  getPollingPlaceId,
  getPrintJobStatus,
  printBallot,
} from '../api.ts';
import {
  getPartyOptions,
  isPrinterReady,
  partyIdFromOptionValue,
} from '../utils.ts';
import { PRINT_HANDOFF_MODAL_LINGER_SECONDS } from '../constants.ts';

const FormSection = styled.div`
  display: flex;
  flex-direction: column;
  gap: 0.5rem;
  overflow-y: hidden;

  > fieldset {
    /* Ensure RadioGroups can scroll if they overflow */
    overflow-y: auto;

    /* Extra padding to prevent clipping of focus outline.
     * The gap is slightly reduced on FormSection's with RadioGroups
     * to compensate.
     */
    padding: 0.25rem;
  }

  > strong {
    padding-left: 0.25rem;
  }
`;

const FooterSection = styled.div`
  display: flex;
  flex-direction: row;
  align-items: center;
  justify-content: center;
  gap: 0.5rem;
`;

export function PrintScreen({
  isElectionManagerAuth,
}: {
  isElectionManagerAuth?: boolean;
}): JSX.Element | null {
  const [numCopies, setNumCopies] = useState<number | ''>(1);
  const [searchValue, setSearchValue] = useState<string>('');
  const [selectedPrecinctId, setSelectedPrecinctId] = useState<Id>('');
  const [selectedSplitId, setSelectedSplitId] = useState<Id>('');
  const [selectedPartyId, setSelectedPartyId] = useState<Id>('');
  const [selectedLanguageCode, setSelectedLanguageCode] =
    useState<LanguageCode>(LanguageCode.ENGLISH);
  const [isAbsentee, setIsAbsentee] = useState<boolean>(false);
  const printBallotMutation = printBallot.useMutation();

  const getElectionRecordQuery = getElectionRecord.useQuery();
  const getDeviceStatusesQuery = getDeviceStatuses.useQuery();
  const pollingPlaceIdQuery = getPollingPlaceId.useQuery();
  const pollingPlaceId = pollingPlaceIdQuery.data;

  const [printJobId, setPrintJobId] = useState<PrintJobId>();
  const printJobStatusQuery = getPrintJobStatus.useQuery(printJobId);
  const printJobStatus =
    printJobId === undefined
      ? undefined
      : getPrintJobDisplayStatus(printJobStatusQuery.data);
  const printOutcome = printJobStatus?.outcome;

  useEffect(() => {
    if (printOutcome !== 'sent-to-printer') {
      return;
    }
    const timeout = setTimeout(
      () => setPrintJobId(undefined),
      PRINT_HANDOFF_MODAL_LINGER_SECONDS * 1000
    );
    return () => clearTimeout(timeout);
  }, [printOutcome]);

  const precincts = React.useMemo(() => {
    if (!getElectionRecordQuery.data) return [];

    const { election } = getElectionRecordQuery.data.electionDefinition;

    // Election managers can print ballots for any precinct, so don't filter
    // down to the configured polling place's precincts.
    if (isElectionManagerAuth || !pollingPlaceId) return election.precincts;

    const place = pollingPlaceFromElection(election, pollingPlaceId);
    const precinctIds = pollingPlacePrecinctIds(place);

    return election.precincts.filter((p) => precinctIds.has(p.id));
  }, [getElectionRecordQuery.data, pollingPlaceId, isElectionManagerAuth]);

  if (!selectedPrecinctId && precincts.length > 0) {
    // oxlint-disable-next-line @typescript-eslint/no-non-null-assertion
    const defaultSelection = precincts[0]!.id;
    setSelectedPrecinctId(defaultSelection);
  }

  const partyOptions = React.useMemo(() => {
    const election = getElectionRecordQuery.data?.electionDefinition.election;
    if (!election) return [];

    return getPartyOptions({
      election,
      precinctId: selectedPrecinctId,
      splitId: selectedSplitId,
    });
  }, [
    getElectionRecordQuery.data?.electionDefinition.election,
    selectedPrecinctId,
    selectedSplitId,
  ]);

  if (
    !getElectionRecordQuery.isSuccess ||
    !pollingPlaceIdQuery.isSuccess ||
    !getDeviceStatusesQuery.isSuccess
  ) {
    return null;
  }

  const {
    electionDefinition: { election },
  } = assertDefined(getElectionRecordQuery.data);
  const languages = getLanguageOptions(election);
  const hideLanguageSelection = languages.length === 1;

  const { printer } = getDeviceStatusesQuery.data;
  const hidePartySelection = partyOptions.length === 0;

  // If VxPrint is configured for a single precinct, hide the precinct
  // selection for Poll Workers and default to the configured precinct
  const hidePrecinctSelection =
    precincts.length === 1 && !isElectionManagerAuth;
  const selectedPrecinct = selectedPrecinctId
    ? precincts.find((p) => p.id === selectedPrecinctId)
    : undefined;

  const availableSplits =
    selectedPrecinct && hasSplits(selectedPrecinct)
      ? selectedPrecinct.splits
      : [];
  const hideSplitSelection = availableSplits.length === 0;

  if (
    selectedPartyId &&
    !partyOptions.find((o) => o.value === selectedPartyId)
  ) {
    setSelectedPartyId('');
  }

  // @coverage-defer
  function handlePrint() {
    assert(numCopies !== '');
    printBallotMutation.mutate(
      {
        precinctId: assertDefined(selectedPrecinct).id,
        splitId: selectedSplitId,
        partyId: partyIdFromOptionValue(selectedPartyId),
        languageCode: selectedLanguageCode,
        ballotType: isAbsentee ? BallotType.Absentee : BallotType.Precinct,
        copies: numCopies,
      },
      { onSuccess: setPrintJobId }
    );
  }

  return (
    <ScreenWrapper
      authType={isElectionManagerAuth ? 'election_manager' : 'poll_worker'}
    >
      <Container>
        <TitleBar
          title="Print"
          actions={
            isElectionManagerAuth ? (
              <PrintAllButton printerReady={isPrinterReady(printer)} />
            ) : undefined
          }
        />
        <Form>
          <Column>
            <FormSection
              style={{
                // Grow to fill space when precinct selection is enabled
                flex: hidePrecinctSelection ? undefined : 1,
                // Provide buffer for alignment when precinct selection is hidden
                marginBottom: hidePrecinctSelection ? '2.75rem' : undefined,
              }}
            >
              <PrecinctSelect
                searchValue={searchValue}
                selectedPrecinctId={selectedPrecinctId}
                precincts={precincts}
                onSearch={setSearchValue}
                onSelect={(value) => {
                  if (value !== selectedPrecinctId) {
                    setSelectedPrecinctId(value);
                    setSelectedSplitId('');
                  }
                }}
              />
            </FormSection>
            {hideSplitSelection ? null : (
              <FormSection>
                <strong style={{ marginBottom: '0.25rem' }}>Split</strong>
                <ExpandedSelect
                  selectedValue={selectedSplitId}
                  options={availableSplits.map((split) => ({
                    value: split.id,
                    label: split.name,
                  }))}
                  onSelect={setSelectedSplitId}
                />
              </FormSection>
            )}
          </Column>
          <Column>
            {hidePartySelection ? null : (
              <FormSection style={{ gap: '0.25rem' }}>
                <strong>Party</strong>
                <RadioGroup
                  label="Party"
                  value={selectedPartyId}
                  options={partyOptions}
                  onChange={setSelectedPartyId}
                  hideLabel
                />
              </FormSection>
            )}
            {hideLanguageSelection ? null : (
              // @coverage-defer
              <FormSection style={{ gap: '0.25rem' }}>
                <strong>Language</strong>
                <RadioGroup
                  label="Language"
                  value={selectedLanguageCode}
                  // @coverage-defer
                  options={languages.map((language) => ({
                    label: format.languageDisplayName({
                      languageCode: language,
                      displayLanguageCode: 'en',
                    }),
                    value: language,
                  }))}
                  onChange={setSelectedLanguageCode}
                  hideLabel
                />
              </FormSection>
            )}
          </Column>
        </Form>
        <Footer>
          {isElectionManagerAuth && (
            <FooterSection style={{ marginRight: 'auto' }}>
              <strong>Ballot Type:</strong>
              <SegmentedButton
                label="Precinct or Absentee"
                // @coverage-defer
                selectedOptionId={isAbsentee ? 'absentee' : 'precinct'}
                options={[
                  { label: 'Precinct', id: 'precinct' },
                  { label: 'Absentee', id: 'absentee' },
                ]}
                // @coverage-defer
                onChange={(newValue) => {
                  setIsAbsentee(newValue === 'absentee');
                }}
                hideLabel
              />
            </FooterSection>
          )}
          <FooterSection>
            <strong>Copies:</strong>
            <NumberInput
              value={numCopies}
              onChange={setNumCopies}
              style={{ width: '4rem' }}
            />
          </FooterSection>
          <PrintButton
            icon="Print"
            color="primary"
            fill="filled"
            onPress={handlePrint}
            disabled={
              !selectedPrecinct ||
              !selectedLanguageCode ||
              (!hidePartySelection && !selectedPartyId) ||
              (!hideSplitSelection && !selectedSplitId) ||
              !numCopies ||
              !isPrinterReady(printer)
            }
          >
            Print Ballot
          </PrintButton>
        </Footer>
        {printOutcome !== 'failed' &&
          (printBallotMutation.isLoading || printJobId !== undefined) && (
            <Modal centerContent content={<Loading>Printing</Loading>} />
          )}
        {printOutcome === 'failed' && (
          <PrintJobFailedModal
            multipleBallotsAttempted={false}
            reason={printJobStatus?.reason}
            onClose={() => setPrintJobId(undefined)}
          />
        )}
      </Container>
    </ScreenWrapper>
  );
}
