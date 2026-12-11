import type React from 'react';
import { Callout, type CalloutProps, H3, Icons, styled } from '@votingworks/ui';
import type { FinalizeBlocker } from '@votingworks/election-definition-backend';
import type { ElectionId } from '@votingworks/types';
import { useElectionDefinitionApi } from './election_definition_context.tsx';
import { Row } from './layout.tsx';

export type { FinalizeBlocker };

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
  electionId: ElectionId
): FinalizeBlockerResult {
  const api = useElectionDefinitionApi();
  const getFinalizeBlockerQuery = api.getFinalizeBlocker.useQuery(electionId);

  if (!getFinalizeBlockerQuery.isSuccess) {
    return { isLoading: true };
  }

  return {
    isLoading: false,
    finalizeBlocker: getFinalizeBlockerQuery.data ?? undefined,
  };
}

export function FinalizeBlockerCallout({
  finalizeBlocker,
}: {
  finalizeBlocker: FinalizeBlocker;
}): JSX.Element {
  const isWarning = finalizeBlocker.severity === 'warning';
  return (
    <StatusCallout
      color={isWarning ? 'warning' : 'neutral'}
      icon={isWarning ? <Icons.Warning color="warning" /> : <Icons.Info />}
      title={finalizeBlocker.title}
    >
      {finalizeBlocker.message}
    </StatusCallout>
  );
}

export function FinalizeBlockerStatus({
  electionId,
}: {
  electionId: ElectionId;
}): JSX.Element | null {
  const finalizeBlockerResult = useFinalizeBlocker(electionId);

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
