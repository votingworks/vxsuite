import { H1 } from '@votingworks/ui';
import { Redirect, useParams } from 'react-router-dom';
import { RegisteredVoterCountsEditor } from '@votingworks/election-definition-ui';
import { ElectionNavScreen, Header } from './nav_screen.tsx';
import {
  type ElectionIdParams,
  electionParamRoutes,
  routes,
} from './routes.ts';
import { electionDefinitionApi, getBallotsFinalizedAt } from './api.ts';
import { useTitle } from './hooks/use_title.ts';

export function RegisteredVotersScreen(): JSX.Element | null {
  const { electionId } = useParams<ElectionIdParams>();
  const { title } = electionParamRoutes.registeredVoters.root;
  useTitle(title);
  const getStateFeaturesQuery =
    electionDefinitionApi.getStateFeatures.useQuery(electionId);
  const ballotsFinalizedAtQuery = getBallotsFinalizedAt.useQuery(electionId);

  if (!getStateFeaturesQuery.isSuccess) {
    return null;
  }
  if (getStateFeaturesQuery.data.DISABLE_REGISTERED_VOTER_COUNTS) {
    return <Redirect to={routes.election(electionId).electionInfo.root.path} />;
  }

  return (
    <ElectionNavScreen electionId={electionId}>
      <Header>
        <H1>{title}</H1>
      </Header>
      {ballotsFinalizedAtQuery.isSuccess && (
        <RegisteredVoterCountsEditor
          electionId={electionId}
          isLocked={!!ballotsFinalizedAtQuery.data}
        />
      )}
    </ElectionNavScreen>
  );
}
