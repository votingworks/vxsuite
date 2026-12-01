import { H1 } from '@votingworks/ui';
import { useParams } from 'react-router-dom';
import { PartiesEditor } from '@votingworks/election-definition-ui';
import { ElectionNavScreen, Header } from './nav_screen.tsx';
import { type ElectionIdParams, electionParamRoutes } from './routes.ts';
import { getBallotsFinalizedAt } from './api.ts';
import { useTitle } from './hooks/use_title.ts';
import { PartyAudioPanel } from './party_audio_panel.tsx';

export function PartiesScreen(): JSX.Element {
  const { electionId } = useParams<ElectionIdParams>();
  const { title } = electionParamRoutes.parties.root;
  useTitle(title);
  const ballotsFinalizedAtQuery = getBallotsFinalizedAt.useQuery(electionId);

  return (
    <ElectionNavScreen electionId={electionId}>
      <Header>
        <H1>{title}</H1>
      </Header>
      {ballotsFinalizedAtQuery.isSuccess && (
        <PartiesEditor
          electionId={electionId}
          isLocked={!!ballotsFinalizedAtQuery.data}
          AudioPanel={PartyAudioPanel}
        />
      )}
    </ElectionNavScreen>
  );
}
