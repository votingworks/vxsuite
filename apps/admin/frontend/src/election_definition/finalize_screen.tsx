import React, { useState } from 'react';
import { Redirect, Route, Switch, useParams } from 'react-router-dom';
import {
  Button,
  Card,
  Font,
  Icons,
  Modal,
  P,
  ProgressBar,
  styled,
} from '@votingworks/ui';
import type { ElectionPackageRenderingStatus } from '@votingworks/admin-backend';
import { throwIllegalValue } from '@votingworks/basics';
import {
  FinalizeBlockerCallout,
  StatusCallout,
  useFinalizeBlocker,
} from '@votingworks/election-definition-ui';
import type { ElectionId } from '@votingworks/types';
import {
  electionDefinitionApi,
  finalizeElection,
  getCurrentInProgressElection,
  getElectionPackageRenderingStatus,
  getSystemLimitViolation,
  saveElectionPackageBallots,
} from '../api.ts';
import { SaveBackendFileModal } from '../components/save_backend_file_modal.tsx';
import { routerPaths } from '../router_paths.ts';
import { ElectionDefinitionNavigationScreen } from './election_definition_navigation_screen.tsx';

const Content = styled.div`
  display: flex;
  flex-direction: column;
  gap: 1rem;
  max-width: 40rem;
`;

const Row = styled.div`
  align-items: center;
  display: flex;
  gap: 1rem;
  justify-content: space-between;
`;

function FinalizeElectionButton({
  electionId,
}: {
  electionId: ElectionId;
}): JSX.Element {
  const finalizeElectionMutation = finalizeElection.useMutation();
  const [isConfirming, setIsConfirming] = useState(false);

  return (
    <React.Fragment>
      <Button
        icon="Done"
        color="primary"
        fill="outlined"
        onPress={() => setIsConfirming(true)}
      >
        Finalize Election
      </Button>
      {isConfirming && (
        <Modal
          title="Finalize Election"
          content={
            <P>
              Once the election is finalized it can no longer be edited. This
              may take several minutes.
            </P>
          }
          actions={
            <React.Fragment>
              <Button
                icon="Done"
                variant="primary"
                disabled={finalizeElectionMutation.isLoading}
                onPress={() =>
                  finalizeElectionMutation.mutate(
                    { electionId },
                    { onSuccess: () => setIsConfirming(false) }
                  )
                }
              >
                Finalize Election
              </Button>
              <Button onPress={() => setIsConfirming(false)}>Cancel</Button>
            </React.Fragment>
          }
        />
      )}
    </React.Fragment>
  );
}

function NotFinalizedCallout({
  electionId,
}: {
  electionId: ElectionId;
}): JSX.Element | null {
  const getElectionInfoQuery =
    electionDefinitionApi.getElectionInfo.useQuery(electionId);
  const finalizeBlockerResult = useFinalizeBlocker(
    electionId,
    'VxAdmin',
    getSystemLimitViolation.useQuery(electionId)
  );

  if (!getElectionInfoQuery.isSuccess || finalizeBlockerResult.isLoading) {
    return null;
  }
  const electionInfo = getElectionInfoQuery.data;

  if (electionInfo.title === '' || electionInfo.jurisdictionName === '') {
    return (
      <StatusCallout
        color="neutral"
        icon={<Icons.Info />}
        title="Election Incomplete"
      >
        Enter the election title and jurisdiction in Election Info before
        finalizing.
      </StatusCallout>
    );
  }

  const { finalizeBlocker } = finalizeBlockerResult;
  if (finalizeBlocker) {
    return <FinalizeBlockerCallout finalizeBlocker={finalizeBlocker} />;
  }

  return (
    <StatusCallout
      color="neutral"
      icon={<Icons.Info />}
      title="Election Not Finalized"
      action={<FinalizeElectionButton electionId={electionId} />}
    >
      Proof each ballot style, then finalize the election.
    </StatusCallout>
  );
}

const BALLOT_MODE_LABELS = {
  official: {
    title: 'Official Ballots',
    lowercase: 'official ballots',
    description: 'Official precinct and absentee ballots, ready for printing.',
  },
  test: {
    title: 'Test Ballots',
    lowercase: 'test ballots',
    description:
      'Unofficial ballots for use with VotingWorks machines in Test Mode.',
  },
} as const;

function SaveBallotsCard({
  electionId,
  ballotMode,
  ballotsPath,
}: {
  electionId: ElectionId;
  ballotMode: 'official' | 'test';
  ballotsPath: string;
}): JSX.Element {
  const saveBallotsMutation = saveElectionPackageBallots.useMutation();
  const [isSaveModalOpen, setIsSaveModalOpen] = useState(false);
  const labels = BALLOT_MODE_LABELS[ballotMode];

  return (
    <Card>
      <Row>
        <div>
          <Font weight="bold">{labels.title}</Font>
          <P>{labels.description}</P>
        </div>
        <Button icon="Export" onPress={() => setIsSaveModalOpen(true)}>
          Save {labels.title}
        </Button>
      </Row>
      {isSaveModalOpen && (
        <SaveBackendFileModal
          saveFileStatus={saveBallotsMutation.status}
          saveFile={({ filename }) =>
            saveBallotsMutation.mutate({ electionId, ballotMode, filename })
          }
          saveFileResult={saveBallotsMutation.data}
          resetSaveFileResult={saveBallotsMutation.reset}
          onClose={() => setIsSaveModalOpen(false)}
          fileType={labels.lowercase}
          fileTypeTitle={labels.title}
          filename={ballotsPath.slice(ballotsPath.lastIndexOf('/') + 1)}
        />
      )}
    </Card>
  );
}

function FinalizeContent({
  electionId,
  electionPackage,
}: {
  electionId: ElectionId;
  electionPackage: ElectionPackageRenderingStatus | null;
}): JSX.Element {
  if (!electionPackage) {
    return <NotFinalizedCallout electionId={electionId} />;
  }

  switch (electionPackage.status) {
    case 'building': {
      const { progress } = electionPackage;
      return (
        <StatusCallout color="primary" title="Finalizing Election">
          <P>{progress ? progress.label : 'Preparing to render ballots'}</P>
          <ProgressBar
            progress={progress?.total ? progress.progress / progress.total : 0}
          />
        </StatusCallout>
      );
    }

    case 'failed':
      return (
        <React.Fragment>
          <StatusCallout
            color="danger"
            icon={<Icons.Danger color="danger" />}
            title="Finalizing Failed"
          >
            {electionPackage.error}
          </StatusCallout>
          <NotFinalizedCallout electionId={electionId} />
        </React.Fragment>
      );

    case 'succeeded':
      return (
        <React.Fragment>
          <StatusCallout
            color="primary"
            icon={<Icons.Done color="primary" />}
            title="Election Finalized"
          >
            The election can no longer be edited. Save ballots to a USB drive
            for printing.
          </StatusCallout>
          {electionPackage.ballotFilesAvailable ? (
            <React.Fragment>
              <SaveBallotsCard
                electionId={electionId}
                ballotMode="official"
                ballotsPath={electionPackage.officialBallotsPath}
              />
              {electionPackage.testBallotsPath && (
                <SaveBallotsCard
                  electionId={electionId}
                  ballotMode="test"
                  ballotsPath={electionPackage.testBallotsPath}
                />
              )}
            </React.Fragment>
          ) : (
            <StatusCallout
              color="warning"
              icon={<Icons.Warning color="warning" />}
              title="Ballot Files Unavailable"
            >
              The ballot files for this election are not on this machine, so
              they cannot be saved. This can happen after restoring a backup.
            </StatusCallout>
          )}
        </React.Fragment>
      );

    case 'loaded':
      return <Redirect to={routerPaths.electionDefinitionInfo(electionId)} />;

    default: {
      throwIllegalValue(electionPackage, 'status');
    }
  }
}

function FinalizeElection({
  electionId,
}: {
  electionId: ElectionId;
}): JSX.Element | null {
  const getElectionPackageQuery =
    getElectionPackageRenderingStatus.usePollingQuery(electionId);

  if (!getElectionPackageQuery.isSuccess) {
    return null;
  }

  return (
    <ElectionDefinitionNavigationScreen
      electionId={electionId}
      title="Finalize"
    >
      <Content>
        <FinalizeContent
          electionId={electionId}
          electionPackage={getElectionPackageQuery.data}
        />
      </Content>
    </ElectionDefinitionNavigationScreen>
  );
}

function FinalizeElectionScreen(): JSX.Element | null {
  const { electionId } = useParams<{ electionId: ElectionId }>();
  const getCurrentInProgressElectionQuery =
    getCurrentInProgressElection.useQuery();

  if (!getCurrentInProgressElectionQuery.isSuccess) {
    return null;
  }
  if (getCurrentInProgressElectionQuery.data?.electionId !== electionId) {
    return <Redirect to={routerPaths.election} />;
  }

  return <FinalizeElection electionId={electionId} />;
}

export function FinalizeScreen(): JSX.Element {
  return (
    <Switch>
      <Route path={`${routerPaths.finalize}/:electionId`}>
        <FinalizeElectionScreen />
      </Route>
      <Redirect to={routerPaths.election} />
    </Switch>
  );
}
