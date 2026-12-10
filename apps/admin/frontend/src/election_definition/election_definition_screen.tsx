import {
  Redirect,
  Route,
  Switch,
  useHistory,
  useParams,
} from 'react-router-dom';
import { DesktopPalette, RouterTabBar, styled } from '@votingworks/ui';
import {
  ContestsEditor,
  DistrictsEditor,
  ElectionInfoEditor,
  PartiesEditor,
  PollingPlacesEditor,
  PrecinctsEditor,
  RegisteredVoterCountsEditor,
} from '@votingworks/election-definition-ui';
import type { ElectionId } from '@votingworks/types';
import { routerPaths } from '../router_paths.ts';
import {
  electionDefinitionApi,
  getCurrentInProgressElection,
  getElectionPackageRenderingStatus,
} from '../api.ts';
import { ElectionDefinitionNavigationScreen } from './election_definition_navigation_screen.tsx';
import { useLastDefinitionTabPath } from './last_definition_tab_context.tsx';

const Container = styled.div`
  display: grid;
  grid-template-rows: min-content 1fr;
  height: 100%;
  overflow-y: hidden;
`;

const TabBar = styled(RouterTabBar)`
  border-color: ${DesktopPalette.Gray30};
  gap: 0.5rem;
  padding: 1rem 1rem 0;

  > button {
    min-width: 0;
    padding: 0.5rem 0.75rem;
  }
`;

function DefinitionScreen(): JSX.Element | null {
  const { electionId } = useParams<{ electionId: ElectionId }>();
  const getCurrentInProgressElectionQuery =
    getCurrentInProgressElection.useQuery();

  if (!getCurrentInProgressElectionQuery.isSuccess) {
    return null;
  }
  if (getCurrentInProgressElectionQuery.data?.electionId !== electionId) {
    return <Redirect to={routerPaths.election} />;
  }

  return <DefinitionTabs electionId={electionId} />;
}

function DefinitionTabs({
  electionId,
}: {
  electionId: ElectionId;
}): JSX.Element | null {
  const history = useHistory();
  const lastDefinitionTabPath = useLastDefinitionTabPath();
  const getStateFeaturesQuery =
    electionDefinitionApi.getStateFeatures.useQuery(electionId);
  const getElectionPackageQuery =
    getElectionPackageRenderingStatus.usePollingQuery(electionId);
  const infoPath = routerPaths.electionDefinitionInfo(electionId);
  const districtsPath = routerPaths.electionDefinitionDistricts(electionId);
  const precinctsPath = routerPaths.electionDefinitionPrecincts(electionId);
  const pollingPlacesPath =
    routerPaths.electionDefinitionPollingPlaces(electionId);
  const partiesPath = routerPaths.electionDefinitionParties(electionId);
  const contestsPath = routerPaths.electionDefinitionContests(electionId);
  const registeredVotersPath =
    routerPaths.electionDefinitionRegisteredVoterCounts(electionId);

  if (!getStateFeaturesQuery.isSuccess || !getElectionPackageQuery.isSuccess) {
    return null;
  }
  const electionPackage = getElectionPackageQuery.data;
  const isLocked = !!electionPackage && electionPackage.status !== 'failed';
  const canEditPollingPlaces = !!getStateFeaturesQuery.data.EDIT_POLLING_PLACES;
  const canEditRegisteredVoters =
    !getStateFeaturesQuery.data.DISABLE_REGISTERED_VOTER_COUNTS;
  const tabs = [
    { title: 'Election Info', path: infoPath },
    { title: 'Districts', path: districtsPath },
    { title: 'Precincts', path: precinctsPath },
    ...(canEditPollingPlaces
      ? [{ title: 'Polling Places', path: pollingPlacesPath }]
      : []),
    { title: 'Parties', path: partiesPath },
    { title: 'Contests', path: contestsPath },
    ...(canEditRegisteredVoters
      ? [{ title: 'Registered Voters', path: registeredVotersPath }]
      : []),
  ];
  const redirectPath =
    tabs.find((tab) => tab.path === lastDefinitionTabPath)?.path ?? infoPath;

  return (
    <ElectionDefinitionNavigationScreen electionId={electionId}>
      <Container>
        <TabBar tabs={tabs} />
        <Switch>
          <Route exact path={routerPaths.electionDefinitionInfo(':electionId')}>
            <ElectionInfoEditor
              electionId={electionId}
              isLocked={isLocked}
              isDeleteDisabled={isLocked}
              onElectionDeleted={() => history.push(routerPaths.election)}
            />
          </Route>
          <Route path={routerPaths.electionDefinitionDistricts(':electionId')}>
            <DistrictsEditor electionId={electionId} isLocked={isLocked} />
          </Route>
          <Route path={routerPaths.electionDefinitionPrecincts(':electionId')}>
            <PrecinctsEditor electionId={electionId} isLocked={isLocked} />
          </Route>
          {canEditPollingPlaces && (
            <Route
              path={routerPaths.electionDefinitionPollingPlaces(':electionId')}
            >
              <PollingPlacesEditor
                electionId={electionId}
                isLocked={isLocked}
              />
            </Route>
          )}
          <Route path={routerPaths.electionDefinitionParties(':electionId')}>
            <PartiesEditor electionId={electionId} isLocked={isLocked} />
          </Route>
          <Route path={routerPaths.electionDefinitionContests(':electionId')}>
            <ContestsEditor electionId={electionId} isLocked={isLocked} />
          </Route>
          {canEditRegisteredVoters && (
            <Route
              path={routerPaths.electionDefinitionRegisteredVoterCounts(
                ':electionId'
              )}
            >
              <RegisteredVoterCountsEditor
                electionId={electionId}
                isLocked={isLocked}
              />
            </Route>
          )}
          <Redirect to={redirectPath} />
        </Switch>
      </Container>
    </ElectionDefinitionNavigationScreen>
  );
}

export function ElectionDefinitionScreen(): JSX.Element {
  return (
    <Switch>
      <Route path={`${routerPaths.electionDefinition}/:electionId`}>
        <DefinitionScreen />
      </Route>
      <Redirect to={routerPaths.election} />
    </Switch>
  );
}
