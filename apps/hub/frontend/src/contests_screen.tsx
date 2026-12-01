import { H1 } from '@votingworks/ui';
import { useParams } from 'react-router-dom';
import { ContestsEditor } from '@votingworks/election-definition-ui';
import { ElectionNavScreen, Header } from './nav_screen.tsx';
import { type ElectionIdParams, electionParamRoutes } from './routes.ts';
import { getBallotsFinalizedAt } from './api.ts';
import { useTitle } from './hooks/use_title.ts';
import { ContestAudioPanel } from './contest_audio_panel.tsx';

export function ContestsScreen(): JSX.Element {
  const { electionId } = useParams<ElectionIdParams>();
  const { title } = electionParamRoutes.contests.root;
  useTitle(title);
  const ballotsFinalizedAtQuery = getBallotsFinalizedAt.useQuery(electionId);

  return (
    <ElectionNavScreen electionId={electionId}>
      <Header>
        <H1>{title}</H1>
      </Header>
      {ballotsFinalizedAtQuery.isSuccess && (
        <ContestsEditor
          electionId={electionId}
          isLocked={!!ballotsFinalizedAtQuery.data}
          AudioPanel={ContestAudioPanel}
        />
      )}
    </ElectionNavScreen>
  );
}
