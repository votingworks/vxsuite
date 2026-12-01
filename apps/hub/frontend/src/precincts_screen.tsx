import { H1 } from '@votingworks/ui';
import { useParams } from 'react-router-dom';
import { PrecinctsEditor } from '@votingworks/election-definition-ui';
import { ElectionNavScreen, Header } from './nav_screen.tsx';
import { type ElectionIdParams, electionParamRoutes } from './routes.ts';
import { getBallotsFinalizedAt } from './api.ts';
import { useTitle } from './hooks/use_title.ts';
import { PrecinctAudioPanel } from './precinct_audio_panel.tsx';

export function PrecinctsScreen(): JSX.Element {
  const { electionId } = useParams<ElectionIdParams>();
  const { title } = electionParamRoutes.precincts.root;
  useTitle(title);
  const ballotsFinalizedAtQuery = getBallotsFinalizedAt.useQuery(electionId);

  return (
    <ElectionNavScreen electionId={electionId}>
      <Header>
        <H1>{title}</H1>
      </Header>
      {ballotsFinalizedAtQuery.isSuccess && (
        <PrecinctsEditor
          electionId={electionId}
          isLocked={!!ballotsFinalizedAtQuery.data}
          AudioPanel={PrecinctAudioPanel}
        />
      )}
    </ElectionNavScreen>
  );
}
