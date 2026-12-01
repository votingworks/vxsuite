import { assert } from '@votingworks/basics';
import { format } from '@votingworks/utils';
import type { Voter } from '@votingworks/types';
import {
  StyledReceipt,
  VoterName,
  PartyName,
  type ReceiptMetadataProps,
  ReceiptMetadata,
  ReceiptIcon,
} from './receipt_helpers.tsx';
import { getCurrentTime } from '../get_current_time.ts';

export function MarkInactiveReceipt({
  voter,
  ...metadata
}: {
  voter: Voter;
  machineId: string;
} & ReceiptMetadataProps): JSX.Element {
  const { isInactive } = voter;
  assert(isInactive);

  return (
    <StyledReceipt>
      <div
        style={{
          display: 'flex',
          justifyContent: 'space-between',
          gap: '1rem',
        }}
      >
        <div>
          <div>
            <strong>Voter Marked Inactive</strong>
          </div>
          <div>
            {format.localeNumericDateAndTime(new Date(getCurrentTime()))}
          </div>
        </div>

        <ReceiptIcon icon="Cancel" />
      </div>

      <div>
        <strong>Voter</strong>
      </div>
      <div>
        <VoterName voter={voter} />
      </div>
      <div>
        <PartyName party={voter.party} />
      </div>
      <div>Voter ID: {voter.voterId}</div>

      <ReceiptMetadata {...metadata} />
    </StyledReceipt>
  );
}
