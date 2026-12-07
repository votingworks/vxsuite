import { Button, Callout, styled } from '@votingworks/ui';
import { format } from '@votingworks/utils';
import { dismissDiscardedBatches, getDiscardedBatches } from '../api.ts';

const Message = styled.span`
  flex: 1;
`;

const DismissButton = styled(Button)`
  && {
    align-self: flex-start;
    margin: -0.5rem -0.5rem 0 0;
    padding: 0.5rem;
  }
`;

/** Warns the operator that sheets in batches left incomplete at the last shutdown were not counted. */
export function DiscardedBatchesNotice(): JSX.Element | null {
  const discardedBatchesQuery = getDiscardedBatches.useQuery();
  const dismissMutation = dismissDiscardedBatches.useMutation();
  const discardedBatches = discardedBatchesQuery.data;
  if (!discardedBatches) {
    return null;
  }

  const { batchCount, sheetCount } = discardedBatches;
  const batches =
    batchCount === 1
      ? 'The in-progress batch was stopped unexpectedly and has been discarded.'
      : `${format.count(batchCount)} in-progress batches were stopped unexpectedly and have been discarded.`;
  const possessive = batchCount === 1 ? 'Its' : 'Their';
  const sheets =
    sheetCount === 1
      ? `${possessive} 1 sheet was not counted and must be rescanned.`
      : `${possessive} ${format.count(sheetCount)} sheets were not counted and must be rescanned.`;
  return (
    <Callout icon="Warning" color="warning">
      <Message>{`${batches} ${sheets}`}</Message>
      <DismissButton
        aria-label="Dismiss"
        icon="X"
        fill="transparent"
        onPress={() => dismissMutation.mutate()}
        disabled={dismissMutation.isLoading}
      />
    </Callout>
  );
}
