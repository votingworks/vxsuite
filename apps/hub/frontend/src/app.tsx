import './polyfills.ts';
import * as Sentry from '@sentry/browser';
import {
  AppBase,
  ErrorBoundary,
  LoadingAnimation,
  Main,
  Screen,
} from '@votingworks/ui';
import { BrowserRouter, Redirect, Route, Switch } from 'react-router-dom';
import { QueryClientProvider } from '@tanstack/react-query';
import {
  ElectionDefinitionContextProvider,
  type UnexpectedErrorContext,
} from '@votingworks/election-definition-ui';
import { useState } from 'react';
import {
  type ApiClient,
  ApiClientContext,
  createApiClient,
  createQueryClient,
  electionDefinitionApi,
  getUser,
} from './api.ts';
import {
  createUnauthenticatedApiClient,
  type UnauthenticatedApiClient,
  UnauthenticatedApiClientContext,
} from './public_api.ts';
import { electionParamRoutes, routes, resultsRoutes } from './routes.ts';
import { ElectionInfoScreen } from './election_info_screen.tsx';
import { ContestsScreen } from './contests_screen.tsx';
import { BallotsScreen } from './ballots_screen.tsx';
import { SystemSettingsScreen } from './system_settings_screen.tsx';
import { ExportScreen } from './export_screen.tsx';
import { ErrorScreen } from './error_screen.tsx';
import { ReportingResultsConfirmationScreen } from './reporting_results_confirmation_screen.tsx';
import { LiveReportsScreen } from './live_reports_screen.tsx';
import { ConvertResultsScreen } from './convert_results_screen.tsx';
import { PartiesScreen } from './parties_screen.tsx';
import { RegisteredVotersScreen } from './registered_voters_screen.tsx';
import { DistrictsScreen } from './districts_screen.tsx';
import { PrecinctsScreen } from './precincts_screen.tsx';
import { HomeScreen } from './home_screen.tsx';
import { DownloadsScreen } from './downloads_screen.tsx';
import { PollingPlacesScreen } from './polling_places_screen.tsx';

// @coverage-defer
function reportUnexpectedError(
  error: unknown,
  { action }: UnexpectedErrorContext
): void {
  Sentry.captureException(error, { tags: { action } });
}

// @coverage-defer
function ElectionScreens(): JSX.Element {
  return (
    <Switch>
      <Route
        path={electionParamRoutes.electionInfo.root.path}
        component={ElectionInfoScreen}
      />
      <Route
        path={electionParamRoutes.districts.root.path}
        component={DistrictsScreen}
      />
      <Route
        path={electionParamRoutes.precincts.root.path}
        component={PrecinctsScreen}
      />
      <Route
        path={electionParamRoutes.pollingPlaces.root.path}
        component={PollingPlacesScreen}
      />
      <Route
        path={electionParamRoutes.parties.root.path}
        component={PartiesScreen}
      />
      <Route
        path={electionParamRoutes.contests.root.path}
        component={ContestsScreen}
      />
      <Route
        path={electionParamRoutes.registeredVoters.root.path}
        component={RegisteredVotersScreen}
      />
      <Route
        path={electionParamRoutes.ballots.root.path}
        component={BallotsScreen}
      />
      <Route
        path={electionParamRoutes.systemSettings.path}
        component={SystemSettingsScreen}
      />
      <Route path={electionParamRoutes.export.path} component={ExportScreen} />
      <Route
        path={electionParamRoutes.downloads.path}
        component={DownloadsScreen}
      />
      <Route
        path={electionParamRoutes.reports.root.path}
        component={LiveReportsScreen}
      />
      <Route
        path={electionParamRoutes.convertResults.path}
        component={ConvertResultsScreen}
      />
      <Redirect
        from={electionParamRoutes.root.path}
        to={electionParamRoutes.electionInfo.root.path}
      />
    </Switch>
  );
}

function WaitForUserInfo(props: { children: React.ReactNode }) {
  const { children } = props;

  const userLoaded = getUser.useQuery().isSuccess;
  if (!userLoaded) {
    return (
      <Screen>
        <Main centerChild>
          <LoadingAnimation />
        </Main>
      </Screen>
    );
  }

  return children;
}

export function App({
  // @coverage-defer
  apiClient = createApiClient(),
  unauthenticatedApiClient = createUnauthenticatedApiClient(),
}: {
  apiClient?: ApiClient;
  unauthenticatedApiClient?: UnauthenticatedApiClient;
}): JSX.Element {
  const [electionsFilterText, setElectionsFilterText] = useState('');
  return (
    <AppBase
      defaultColorMode="desktop"
      defaultSizeMode="desktop"
      showScrollBars
    >
      <ErrorBoundary errorMessage={ErrorScreen}>
        <QueryClientProvider client={createQueryClient()}>
          <BrowserRouter>
            <Switch>
              <Route path={resultsRoutes.root.path} exact>
                <UnauthenticatedApiClientContext.Provider
                  value={unauthenticatedApiClient}
                >
                  <ReportingResultsConfirmationScreen />
                </UnauthenticatedApiClientContext.Provider>
              </Route>
              <ApiClientContext.Provider value={apiClient}>
                <ElectionDefinitionContextProvider
                  api={electionDefinitionApi}
                  reportUnexpectedError={reportUnexpectedError}
                >
                  <WaitForUserInfo>
                    <Route path={routes.root.path} exact>
                      <HomeScreen
                        electionsFilterText={electionsFilterText}
                        setElectionsFilterText={setElectionsFilterText}
                      />
                    </Route>
                    <Route
                      path={electionParamRoutes.root.path}
                      component={ElectionScreens}
                    />
                  </WaitForUserInfo>
                </ElectionDefinitionContextProvider>
              </ApiClientContext.Provider>
            </Switch>
          </BrowserRouter>
        </QueryClientProvider>
      </ErrorBoundary>
    </AppBase>
  );
}
