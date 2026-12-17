import React, { useContext } from 'react';
import { Switch, Route, Redirect } from 'react-router-dom';
import {
  SetupCardReaderPage,
  InvalidCardScreen,
  UnlockMachineScreen,
  RemoveCardScreen,
  VendorScreen,
} from '@votingworks/ui';

import {
  isElectionManagerAuth,
  isSystemAdministratorAuth,
  isVendorAuth,
} from '@votingworks/utils';
import type { ManualResultsVotingMethod } from '@votingworks/admin-backend';
import { assert } from '@votingworks/basics';
import { ElectionDefinitionContextProvider } from '@votingworks/election-definition-ui';
import { AppContext } from '../contexts/app_context.ts';
import { routerPaths } from '../router_paths.ts';
import { ElectionScreen } from '../screens/election_screen.tsx';
import { UnconfiguredScreen } from '../screens/unconfigured_screen.tsx';
import { TallyScreen } from '../screens/tally/tally_screen.tsx';
import { TallyWriteInReportScreen } from '../screens/reporting/write_in_adjudication_report_screen.tsx';
import { WriteInImageReportScreen } from '../screens/reporting/write_in_image_report_screen.tsx';
import { VoterTurnoutReportScreen } from '../screens/reporting/voter_turnout_report_screen.tsx';
import { EditRegisteredVoterCountsScreen } from '../screens/reporting/edit_registered_voter_counts_screen.tsx';
import { SendTallyReportsScreen } from '../screens/reporting/send_tally_reports_screen.tsx';
import { ManualTalliesFormScreen } from '../screens/tally/manual_tallies_form_screen.tsx';
import { SmartCardsScreen } from '../screens/smart_cards_screen.tsx';
import { MachineLockedScreen } from '../screens/machine_locked_screen.tsx';
import { SettingsScreen } from '../screens/settings_screen.tsx';
import { ReportsScreen } from '../screens/reporting/reports_screen.tsx';
import {
  checkPin,
  electionDefinitionApi,
  logOut,
  unconfigure,
  useApiClient,
} from '../api.ts';
import { TallyReportBuilder } from '../screens/reporting/tally_report_builder.tsx';
import { BallotCountReportBuilder } from '../screens/reporting/ballot_count_report_builder.tsx';
import { AllPrecinctsTallyReportScreen } from '../screens/reporting/all_precincts_tally_report_screen.tsx';
import { SinglePrecinctTallyReportScreen } from '../screens/reporting/single_precinct_tally_report_screen.tsx';
import { PrecinctBallotCountReport } from '../screens/reporting/precinct_ballot_count_report_screen.tsx';
import { VotingMethodBallotCountReport } from '../screens/reporting/voting_method_ballot_count_report_screen.tsx';
import { FullElectionTallyReportScreen } from '../screens/reporting/full_election_tally_report_screen.tsx';
import { DiagnosticsScreen } from '../screens/diagnostics_screen.tsx';
import { AdjudicationStartScreen } from '../screens/adjudication_start_screen.tsx';
import { BallotAdjudicationScreenWrapper as BallotAdjudicationScreen } from '../screens/ballot_adjudication_screen.tsx';
import { WriteInCandidatesScreen } from '../screens/write_in_candidates_screen.tsx';
import { ElectionDefinitionScreen } from '../election_definition/election_definition_screen.tsx';
import { LastDefinitionTabProvider } from '../election_definition/last_definition_tab_context.tsx';
import { ElectionPackageRenderingRefresher } from '../election_definition/election_package_rendering_refresher.tsx';
import { FinalizeScreen } from '../election_definition/finalize_screen.tsx';
import { AudioScreen } from '../election_definition/audio_screen.tsx';
import { TranslationsScreen } from '../election_definition/translations_screen.tsx';
import { ProofBallotsScreen } from '../election_definition/proof_ballots_screen.tsx';
import { reportUnexpectedError } from '../logger.ts';
import { CvrDataRefresher } from './cvr_data_refresher.tsx';
import { UsbDriveImageFileButton } from './usb_drive_image_file_button.tsx';

export function AppRoutes(): JSX.Element | null {
  const {
    electionDefinition,
    electionPackageHash,
    machineConfig,
    auth,
    isElectionDefinitionEnabled,
  } = useContext(AppContext);
  const election = electionDefinition?.election;
  const apiClient = useApiClient();
  const checkPinMutation = checkPin.useMutation();
  const logOutMutation = logOut.useMutation();
  const unconfigureMutation = unconfigure.useMutation();

  const hasCardReaderAttached = !(
    auth.status === 'logged_out' && auth.reason === 'no_card_reader'
  );
  if (!hasCardReaderAttached) {
    return <SetupCardReaderPage />;
  }

  if (auth.status === 'checking_pin') {
    return (
      <UnlockMachineScreen
        auth={auth}
        checkPin={async (pin) => {
          try {
            await checkPinMutation.mutateAsync({ pin });
          } catch {
            // Handled by default query client error handling
          }
        }}
      />
    );
  }

  if (auth.status === 'remove_card') {
    return (
      <RemoveCardScreen productName="VxAdmin" cardInsertionDirection="right" />
    );
  }

  if (auth.status === 'logged_out') {
    if (
      auth.reason === 'machine_locked' ||
      auth.reason === 'machine_locked_by_session_expiry'
    ) {
      return (
        <MachineLockedScreen
          electionDefinition={electionDefinition}
          electionPackageHash={electionPackageHash}
          machineConfig={machineConfig}
        />
      );
    }
    return (
      <InvalidCardScreen
        reasonAndContext={auth}
        recommendedAction={
          electionDefinition
            ? 'Use a valid election manager or system administrator card.'
            : 'Use a system administrator card.'
        }
        cardInsertionDirection="right"
      />
    );
  }

  if (isVendorAuth(auth)) {
    return (
      <VendorScreen
        apiClient={apiClient}
        canUnconfigure={Boolean(electionDefinition)}
        logOut={logOutMutation.mutate}
        unconfigureMachine={() => unconfigureMutation.mutateAsync()}
      />
    );
  }

  if (isSystemAdministratorAuth(auth)) {
    return (
      <LastDefinitionTabProvider>
        {isElectionDefinitionEnabled && !election && (
          <ElectionPackageRenderingRefresher />
        )}
        <Switch>
          <Route exact path={routerPaths.election}>
            {election ? <ElectionScreen /> : <UnconfiguredScreen />}
          </Route>
          {isElectionDefinitionEnabled && (
            <Route
              path={[
                routerPaths.electionDefinition,
                routerPaths.translations,
                routerPaths.audio,
                routerPaths.proofBallots,
                routerPaths.finalize,
              ]}
            >
              <ElectionDefinitionContextProvider
                api={electionDefinitionApi}
                reportUnexpectedError={reportUnexpectedError}
                ImageFileButton={
                  window.kiosk ? UsbDriveImageFileButton : undefined
                }
              >
                <Switch>
                  <Route path={routerPaths.electionDefinition}>
                    <ElectionDefinitionScreen />
                  </Route>
                  <Route path={routerPaths.translations}>
                    <TranslationsScreen />
                  </Route>
                  <Route path={routerPaths.audio}>
                    <AudioScreen />
                  </Route>
                  <Route path={routerPaths.proofBallots}>
                    <ProofBallotsScreen />
                  </Route>
                  <Route path={routerPaths.finalize}>
                    <FinalizeScreen />
                  </Route>
                </Switch>
              </ElectionDefinitionContextProvider>
            </Route>
          )}
          <Route exact path={routerPaths.smartcards}>
            <SmartCardsScreen />
          </Route>
          <Route exact path={routerPaths.settings}>
            <SettingsScreen />
          </Route>
          <Route exact path={routerPaths.hardwareDiagnostics}>
            <DiagnosticsScreen />
          </Route>
          <Redirect to={routerPaths.election} />
        </Switch>
      </LastDefinitionTabProvider>
    );
  }

  // Election manager UI
  assert(isElectionManagerAuth(auth));
  return (
    <React.Fragment>
      <CvrDataRefresher />
      <Switch>
        <Route exact path={routerPaths.election}>
          <ElectionScreen />
        </Route>
        <Route exact path={routerPaths.ballotAdjudication}>
          <BallotAdjudicationScreen />
        </Route>
        <Route exact path={routerPaths.ballotAdjudicationEscalated}>
          <BallotAdjudicationScreen escalatedOnly />
        </Route>
        <Route exact path={routerPaths.adjudicationCandidates}>
          <WriteInCandidatesScreen />
        </Route>
        <Route path={routerPaths.adjudication}>
          <AdjudicationStartScreen />
        </Route>
        <Route
          path={routerPaths.tallyManualForm({
            precinctId: ':precinctId',
            ballotStyleGroupId: ':ballotStyleGroupId',
            votingMethod: ':votingMethod' as ManualResultsVotingMethod,
          })}
        >
          <ManualTalliesFormScreen />
        </Route>
        <Route path={routerPaths.tally}>
          <TallyScreen />
        </Route>
        <Route exact path={routerPaths.reports}>
          <ReportsScreen />
        </Route>
        <Route exact path={routerPaths.tallyReportBuilder}>
          <TallyReportBuilder />
        </Route>
        <Route exact path={routerPaths.tallyFullReport}>
          <FullElectionTallyReportScreen />
        </Route>
        <Route exact path={routerPaths.tallySinglePrecinctReport}>
          <SinglePrecinctTallyReportScreen />
        </Route>
        <Route exact path={routerPaths.tallyAllPrecinctsReport}>
          <AllPrecinctsTallyReportScreen />
        </Route>
        <Route exact path={routerPaths.ballotCountReportBuilder}>
          <BallotCountReportBuilder />
        </Route>
        <Route exact path={routerPaths.ballotCountReportPrecinct}>
          <PrecinctBallotCountReport />
        </Route>
        <Route exact path={routerPaths.ballotCountReportVotingMethod}>
          <VotingMethodBallotCountReport />
        </Route>
        <Route exact path={[routerPaths.tallyWriteInReport]}>
          <TallyWriteInReportScreen />
        </Route>
        <Route exact path={routerPaths.writeInImageReport}>
          <WriteInImageReportScreen />
        </Route>
        <Route exact path={routerPaths.voterTurnoutReport}>
          <VoterTurnoutReportScreen />
        </Route>
        <Route exact path={routerPaths.editRegisteredVoterCounts}>
          <EditRegisteredVoterCountsScreen />
        </Route>
        <Route exact path={routerPaths.sendTallyReports}>
          <SendTallyReportsScreen />
        </Route>
        <Route exact path={routerPaths.settings}>
          <SettingsScreen />
        </Route>
        <Route exact path={routerPaths.hardwareDiagnostics}>
          <DiagnosticsScreen />
        </Route>
        <Redirect to={routerPaths.election} />
      </Switch>
    </React.Fragment>
  );
}
