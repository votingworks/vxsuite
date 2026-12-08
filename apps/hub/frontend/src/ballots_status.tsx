import React, { useState } from 'react';
import { useParams } from 'react-router-dom';
import { LinkButton, P, Button, Icons, Modal } from '@votingworks/ui';

import {
  FinalizeBlockerCallout,
  StatusCallout,
  useFinalizeBlocker,
} from '@votingworks/election-definition-ui';
import * as api from './api.ts';
import { type ElectionIdParams, routes } from './routes.ts';

export function BallotsStatus(): React.ReactNode {
  const [isConfirmingFinalize, setIsConfirmingFinalize] = useState(false);

  const { electionId } = useParams<ElectionIdParams>();
  const approvedAtQuery = api.getBallotsApprovedAt.useQuery(electionId);
  const finalizedAtQuery = api.getBallotsFinalizedAt.useQuery(electionId);
  const getStateFeaturesQuery =
    api.electionDefinitionApi.getStateFeatures.useQuery(electionId);
  const finalizeBlockerResult = useFinalizeBlocker(electionId, 'VxHub');

  const finalizeBallotsMutation = api.finalizeBallots.useMutation();

  if (
    !finalizedAtQuery.isSuccess ||
    !approvedAtQuery.isSuccess ||
    !getStateFeaturesQuery.isSuccess ||
    finalizeBlockerResult.isLoading
  ) {
    return null;
  }

  const finalized = !!finalizedAtQuery.data;
  const approved = !!approvedAtQuery.data;
  const features = getStateFeaturesQuery.data;

  const { finalizeBlocker } = finalizeBlockerResult;
  if (finalizeBlocker) {
    return <FinalizeBlockerCallout finalizeBlocker={finalizeBlocker} />;
  }

  if (approved) {
    return (
      <StatusCallout
        action={
          <LinkButton
            rightIcon="Next"
            variant="primary"
            to={routes.election(electionId).downloads.path}
          >
            View Downloads
          </LinkButton>
        }
        color="primary"
        icon={<Icons.Done color="primary" />}
        title="Ready for Download"
      >
        Ballots are finalized and approved for download.
      </StatusCallout>
    );
  }

  if (finalized) {
    return (
      <StatusCallout
        color="neutral"
        icon={<Icons.Done color="primary" />}
        title="Ballots Finalized"
      >
        You will receive an email when the election package is ready for
        download.
      </StatusCallout>
    );
  }

  return (
    <React.Fragment>
      <StatusCallout
        action={
          <Button
            icon="Done"
            color="primary"
            fill="outlined"
            disabled={finalizeBallotsMutation.isLoading}
            onPress={() => setIsConfirmingFinalize(true)}
          >
            Finalize Ballots
          </Button>
        }
        color="neutral"
        icon={<Icons.Info />}
        title="Ballots Not Finalized"
      >
        Proof each ballot style, then finalize ballots.
      </StatusCallout>

      {isConfirmingFinalize && (
        <Modal
          title="Finalize Ballots"
          content={
            <P>
              Once ballots are finalized, the election may not be edited
              further.
              {features.POST_FINALIZE_CHANGE_FEE_WARNING && (
                <React.Fragment>
                  {' '}
                  <strong>
                    Requesting a change after finalizing may incur a fee.
                  </strong>
                </React.Fragment>
              )}
            </P>
          }
          actions={
            <React.Fragment>
              <Button
                icon="Done"
                onPress={() =>
                  finalizeBallotsMutation.mutate(
                    { electionId },
                    { onSuccess: () => setIsConfirmingFinalize(false) }
                  )
                }
                variant="primary"
              >
                Finalize Ballots
              </Button>
              <Button onPress={() => setIsConfirmingFinalize(false)}>
                Cancel
              </Button>
            </React.Fragment>
          }
          onOverlayClick={
            // @coverage-exclude: manually tested
            () => setIsConfirmingFinalize(false)
          }
        />
      )}
    </React.Fragment>
  );
}
