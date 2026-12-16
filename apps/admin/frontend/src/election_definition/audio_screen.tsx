import { Redirect, Route, Switch, useParams } from 'react-router-dom';
import type { ElectionId } from '@votingworks/types';
import {
  getCurrentInProgressElection,
  getElectionPackageRenderingStatus,
} from '../api.ts';
import { routerPaths } from '../router_paths.ts';
import { ElectionDefinitionNavigationScreen } from './election_definition_navigation_screen.tsx';

function AudioContent({
  electionId,
}: {
  electionId: ElectionId;
}): JSX.Element | null {
  const getElectionPackageQuery =
    getElectionPackageRenderingStatus.useQuery(electionId);

  if (!getElectionPackageQuery.isSuccess) {
    return null;
  }
  if (getElectionPackageQuery.data?.status === 'loaded') {
    return <Redirect to={routerPaths.electionDefinitionInfo(electionId)} />;
  }

  return (
    <ElectionDefinitionNavigationScreen electionId={electionId} title="Audio">
      {null}
    </ElectionDefinitionNavigationScreen>
  );
}

function AudioElectionScreen(): JSX.Element | null {
  const { electionId } = useParams<{ electionId: ElectionId }>();
  const getCurrentInProgressElectionQuery =
    getCurrentInProgressElection.useQuery();

  if (!getCurrentInProgressElectionQuery.isSuccess) {
    return null;
  }
  if (getCurrentInProgressElectionQuery.data?.electionId !== electionId) {
    return <Redirect to={routerPaths.election} />;
  }

  return <AudioContent electionId={electionId} />;
}

export function AudioScreen(): JSX.Element {
  return (
    <Switch>
      <Route path={`${routerPaths.audio}/:electionId`}>
        <AudioElectionScreen />
      </Route>
      <Redirect to={routerPaths.election} />
    </Switch>
  );
}
