import type { InsertedSmartCardAuth } from '@votingworks/types';
import { InvalidCardScreen as SharedInvalidCardScreen } from '@votingworks/ui';

import { ScreenMainCenterChild } from '../components/layout.tsx';

export function InvalidCardScreen({
  authStatus,
}: {
  authStatus: InsertedSmartCardAuth.LoggedOut;
}): JSX.Element {
  return (
    <ScreenMainCenterChild
      infoBarMode="pollworker"
      voterFacing={false}
      showTestModeBanner={false}
    >
      <SharedInvalidCardScreen
        reasonAndContext={authStatus}
        recommendedAction="Remove the card to continue."
      />
    </ScreenMainCenterChild>
  );
}
