import { H1 } from '@votingworks/ui';
import { useParams } from 'react-router-dom';
import { RegisteredVoterCountsEditor } from '@votingworks/election-definition-ui';
import { ElectionNavScreen, Header } from './nav_screen.tsx';
import { type ElectionIdParams, electionParamRoutes } from './routes.ts';
import { getBallotsFinalizedAt } from './api.ts';
import { useTitle } from './hooks/use_title.ts';

export function RegisteredVotersScreen(): JSX.Element {
  const { electionId } = useParams<ElectionIdParams>();
  const { title } = electionParamRoutes.registeredVoters.root;
  useTitle(title);
  const ballotsFinalizedAtQuery = getBallotsFinalizedAt.useQuery(electionId);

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
