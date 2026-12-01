import type React from 'react';
import { useParams } from 'react-router-dom';

import { H1, MainContent } from '@votingworks/ui';

import { ElectionNavScreen, Header } from './nav_screen.tsx';
import { type ElectionIdParams, routes } from './routes.ts';
import { useTitle } from './hooks/use_title.ts';
import { Downloads } from './downloads.tsx';
import * as api from './api.ts';
import { BallotsStatus } from './ballots_status.tsx';

export function DownloadsScreen(): React.ReactNode {
  const { electionId } = useParams<ElectionIdParams>();
  const { title } = routes.election(electionId).downloads;

  useTitle(title);

  const approvedAt = api.getBallotsApprovedAt.useQuery(electionId);
  if (!approvedAt.isSuccess) return null;

  return (
    <ElectionNavScreen electionId={electionId}>
      <Header>
        <H1>{title}</H1>
      </Header>
      <MainContent>
        {approvedAt.data ? <Downloads /> : <BallotsStatus />}
      </MainContent>
    </ElectionNavScreen>
  );
}
