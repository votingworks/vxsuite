import type React from 'react';
import { Callout, type CalloutProps, H3, Icons, styled } from '@votingworks/ui';
import type { ElectionId } from '@votingworks/types';
import { useElectionDefinitionApi } from './election_definition_context.tsx';
import {
  type FinalizeBlocker,
  getFinalizeBlocker,
} from './finalize_blocker.ts';
import { Row } from './layout.tsx';

const CalloutContent = styled.div`
  align-items: baseline;
  display: flex;
  flex-grow: 1;
  gap: 0.5rem;
`;

export interface StatusCalloutProps extends Omit<
  CalloutProps,
  'children' | 'icon'
> {
  action?: React.ReactNode;
  children?: React.ReactNode;
  icon?: React.ReactNode;
  title: React.ReactNode;
}

export function StatusCallout({
  action,
  children,
  icon,
  title,
  ...rest
}: StatusCalloutProps): JSX.Element {
  return (
    <Callout style={{ maxWidth: '40rem', minWidth: '4rem' }} {...rest}>
      <CalloutContent>
        {icon && <H3 aria-hidden>{icon}</H3>}
        <Row
          style={{
            alignItems: 'center',
            flexGrow: 1,
            flexWrap: 'wrap',
            gap: '0.5rem',
          }}
        >
          <div style={{ flexGrow: 1 }}>
            <H3>{title}</H3>
            <div>{children}</div>
          </div>
          {action}
        </Row>
      </CalloutContent>
    </Callout>
  );
}

export type FinalizeBlockerResult =
  | { isLoading: true }
  | { isLoading: false; finalizeBlocker?: FinalizeBlocker };

export function useFinalizeBlocker(
  electionId: ElectionId,
  appName: string
): FinalizeBlockerResult {
  const api = useElectionDefinitionApi();
  const getElectionInfoQuery = api.getElectionInfo.useQuery(electionId);
  const getStateFeaturesQuery = api.getStateFeatures.useQuery(electionId);
  const listBallotStylesQuery = api.listBallotStyles.useQuery(electionId);
  const listContestsQuery = api.listContests.useQuery(electionId);
  const listPrecinctsQuery = api.listPrecincts.useQuery(electionId);
  const getRegisteredVoterCountsQuery =
    api.getRegisteredVoterCounts.useQuery(electionId);
  const listPollingPlacesQuery = api.listPollingPlaces.useQuery(electionId);

  if (
    !getElectionInfoQuery.isSuccess ||
    !getStateFeaturesQuery.isSuccess ||
    !listBallotStylesQuery.isSuccess ||
    !listContestsQuery.isSuccess ||
    !listPrecinctsQuery.isSuccess ||
    !getRegisteredVoterCountsQuery.isSuccess ||
    !listPollingPlacesQuery.isSuccess
  ) {
    return { isLoading: true };
  }

  return {
    isLoading: false,
    finalizeBlocker: getFinalizeBlocker({
      appName,
      features: getStateFeaturesQuery.data,
      electionType: getElectionInfoQuery.data.type,
      ballotStyles: listBallotStylesQuery.data,
      contests: listContestsQuery.data,
      precincts: listPrecinctsQuery.data,
      registeredVoterCounts: getRegisteredVoterCountsQuery.data,
      pollingPlaces: listPollingPlacesQuery.data,
    }),
  };
}

export function FinalizeBlockerCallout({
  finalizeBlocker,
}: {
  finalizeBlocker: FinalizeBlocker;
}): JSX.Element {
  return (
    <StatusCallout
      color="neutral"
      icon={<Icons.Info />}
      title={finalizeBlocker.title}
    >
      {finalizeBlocker.message}
    </StatusCallout>
  );
}

export function FinalizeBlockerStatus({
  electionId,
  appName,
}: {
  electionId: ElectionId;
  appName: string;
}): JSX.Element | null {
  const finalizeBlockerResult = useFinalizeBlocker(electionId, appName);

  if (
    finalizeBlockerResult.isLoading ||
    !finalizeBlockerResult.finalizeBlocker
  ) {
    return null;
  }
  return (
    <FinalizeBlockerCallout
      finalizeBlocker={finalizeBlockerResult.finalizeBlocker}
    />
  );
}
