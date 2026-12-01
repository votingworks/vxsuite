import { Redirect, Route, Switch, useParams } from 'react-router-dom';
import type { ElectionId } from '@votingworks/types';
import { getCurrentInProgressElection } from '../api.ts';
import { routerPaths } from '../router_paths.ts';
import { ElectionDefinitionNavigationScreen } from './election_definition_navigation_screen.tsx';

function TranslationsElectionScreen(): JSX.Element | null {
  const { electionId } = useParams<{ electionId: ElectionId }>();
  const getCurrentInProgressElectionQuery =
    getCurrentInProgressElection.useQuery();

  if (!getCurrentInProgressElectionQuery.isSuccess) {
    return null;
  }
  if (getCurrentInProgressElectionQuery.data?.electionId !== electionId) {
    return <Redirect to={routerPaths.election} />;
  }

  return (
    <ElectionDefinitionNavigationScreen
      electionId={electionId}
      title="Translations"
    >
      TODO
    </ElectionDefinitionNavigationScreen>
  );
}

export function TranslationsScreen(): JSX.Element {
  return (
    <Switch>
      <Route path={`${routerPaths.translations}/:electionId`}>
        <TranslationsElectionScreen />
      </Route>
      <Redirect to={routerPaths.election} />
    </Switch>
  );
}
