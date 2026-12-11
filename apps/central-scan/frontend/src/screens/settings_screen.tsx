import React, { useContext } from 'react';
import { assert, assertDefined } from '@votingworks/basics';
import {
  Caption,
  CurrentDateAndTime,
  ExportLogsButton,
  H2,
  Icons,
  P,
  PollingPlacePicker,
  SegmentedButton,
  SetClockButton,
  SignedHashValidationButton,
  UnconfigureMachineButton,
  styled,
} from '@votingworks/ui';
import { isElectionManagerAuth } from '@votingworks/utils';
import { useHistory } from 'react-router-dom';
import { ToggleTestModeButton } from '../components/toggle_test_mode_button.tsx';
import { AppContext } from '../contexts/app_context.ts';
import {
  ejectUsbDrive,
  getDoubleFeedEjectionStatus,
  getImprintingStatus,
  getPollingPlaceId,
  logOut,
  setIsDoubleFeedEjectionEnabled,
  setIsImprintingEnabled,
  setPollingPlaceId,
  unconfigure,
  useApiClient,
} from '../api.ts';
import { NavigationScreen } from '../navigation_screen.tsx';

const ButtonRow = styled.div`
  &:not(:last-child) {
    margin-bottom: 0.5rem;
  }
`;

export interface SettingsScreenProps {
  canUnconfigure: boolean;
  hasScannedBatches: boolean;
  isBatchOpen: boolean;
}

export function SettingsScreen({
  canUnconfigure,
  hasScannedBatches,
  isBatchOpen,
}: SettingsScreenProps): JSX.Element {
  const history = useHistory();
  const { auth, electionDefinition, usbDriveStatus } = useContext(AppContext);
  assert(isElectionManagerAuth(auth));
  const apiClient = useApiClient();
  const logOutMutation = logOut.useMutation();
  const unconfigureMutation = unconfigure.useMutation();
  const ejectUsbDriveMutation = ejectUsbDrive.useMutation();
  const pollingPlaceIdQuery = getPollingPlaceId.useQuery();
  const setPollingPlaceIdMutation = setPollingPlaceId.useMutation();
  const imprintingStatusQuery = getImprintingStatus.useQuery();
  const setIsImprintingEnabledMutation = setIsImprintingEnabled.useMutation();
  const doubleFeedEjectionStatusQuery = getDoubleFeedEjectionStatus.useQuery();
  const setIsDoubleFeedEjectionEnabledMutation =
    setIsDoubleFeedEjectionEnabled.useMutation();

  const { election } = assertDefined(electionDefinition);
  const pollingPlaces = assertDefined(election.pollingPlaces);

  async function unconfigureMachine() {
    try {
      await ejectUsbDriveMutation.mutateAsync();
      await unconfigureMutation.mutateAsync({ ignoreBackupRequirement: false });
      history.replace('/');
    } catch {
      // Handled by default query client error handling
    }
  }

  const isEditingElectionSettingsDisabled = isBatchOpen || !canUnconfigure;
  const imprintingStatus = imprintingStatusQuery.data;
  const doubleFeedEjectionStatus = doubleFeedEjectionStatusQuery.data;

  return (
    <NavigationScreen title="Settings">
      <H2>Election</H2>
      <P>
        <ToggleTestModeButton disabled={isEditingElectionSettingsDisabled} />
      </P>
      <ButtonRow>
        <UnconfigureMachineButton
          disabled={isEditingElectionSettingsDisabled}
          unconfigureMachine={unconfigureMachine}
        />
      </ButtonRow>
      {isBatchOpen ? (
        <Caption>
          <Icons.Warning color="warning" /> You cannot change election settings
          while a batch is in progress.
        </Caption>
      ) : !canUnconfigure ? (
        <Caption>
          <Icons.Warning color="warning" /> You must save CVRs before changing
          election settings.
        </Caption>
      ) : undefined}

      <H2>Polling Place</H2>
      <P as="div">
        <PollingPlacePicker
          mode={hasScannedBatches ? 'disabled' : 'default'}
          includedTypes={['absentee', 'election_day', 'early_voting']}
          places={pollingPlaces}
          selectedId={pollingPlaceIdQuery.data ?? undefined}
          selectPlace={(id) => setPollingPlaceIdMutation.mutateAsync({ id })}
          searchable
          style={{ width: '16rem' }}
        />
      </P>
      {hasScannedBatches && (
        <Caption>
          <Icons.Warning color="warning" /> You cannot change the polling place
          once ballots have been scanned.
        </Caption>
      )}

      <H2>Imprinting</H2>
      <P>
        {!imprintingStatus ? (
          <Icons.Loading />
        ) : imprintingStatus.isImprinterDetected ? (
          <React.Fragment>
            <Icons.Done color="success" /> Imprinter detected
          </React.Fragment>
        ) : (
          <React.Fragment>
            <Icons.Info /> Imprinter not detected. Ballots won’t be imprinted,
            even if imprinting is enabled below.
          </React.Fragment>
        )}
      </P>
      <P>
        <SegmentedButton
          disabled={
            !imprintingStatus ||
            setIsImprintingEnabledMutation.isLoading ||
            isBatchOpen
          }
          label="Imprinting"
          hideLabel
          onChange={(optionId) =>
            setIsImprintingEnabledMutation.mutate({
              isImprintingEnabled: optionId === 'enabled',
            })
          }
          options={[
            {
              id: 'enabled',
              label: 'Imprinting Enabled',
            },
            { id: 'disabled', label: 'Imprinting Disabled' },
          ]}
          selectedOptionId={
            !imprintingStatus
              ? undefined
              : imprintingStatus.isImprintingEnabled
                ? 'enabled'
                : 'disabled'
          }
        />
      </P>
      {isBatchOpen && (
        <Caption>
          <Icons.Warning color="warning" /> You cannot toggle imprinting while a
          batch is in progress.
        </Caption>
      )}

      {doubleFeedEjectionStatus?.isSupported && (
        <React.Fragment>
          <H2>Double Feeds</H2>
          <P>
            <SegmentedButton
              disabled={
                setIsDoubleFeedEjectionEnabledMutation.isLoading || isBatchOpen
              }
              label="Double Feeds"
              hideLabel
              onChange={(optionId) =>
                setIsDoubleFeedEjectionEnabledMutation.mutate({
                  isEnabled: optionId === 'eject',
                })
              }
              options={[
                { id: 'eject', label: 'Eject to Rear Tray' },
                { id: 'stop', label: 'Stop Scanning' },
              ]}
              selectedOptionId={
                doubleFeedEjectionStatus.isEnabled ? 'eject' : 'stop'
              }
            />
          </P>
          <P>
            <Caption>
              {doubleFeedEjectionStatus.isEnabled
                ? 'Double-fed sheets go to the rear output tray, uncounted, and scanning continues.'
                : 'Scanning stops at a double-fed sheet so it can be removed.'}
            </Caption>
          </P>
          {isBatchOpen && (
            <Caption>
              <Icons.Warning color="warning" /> You cannot change how double
              feeds are handled while a batch is in progress.
            </Caption>
          )}
        </React.Fragment>
      )}

      <H2>Logs</H2>
      <ButtonRow>
        <ExportLogsButton usbDriveStatus={usbDriveStatus} />
      </ButtonRow>

      <H2>Date and Time</H2>
      <P>
        <CurrentDateAndTime />
      </P>
      <ButtonRow>
        <SetClockButton logOut={() => logOutMutation.mutate()}>
          Set Date and Time
        </SetClockButton>
      </ButtonRow>

      <H2>Security</H2>
      <ButtonRow>
        <SignedHashValidationButton apiClient={apiClient} />
      </ButtonRow>
    </NavigationScreen>
  );
}
