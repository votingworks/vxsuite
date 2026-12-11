import { Callout } from '@votingworks/ui';
import { format } from '@votingworks/utils';

interface Props {
  count: number;
}

/** Tells the operator to rescan the double-fed sheets the scanner sent to its rear output tray. */
export function EjectedDoubleFeedsNotice({ count }: Props): JSX.Element {
  const sent =
    count === 1
      ? '1 double-fed sheet has been sent to the rear output tray during this batch and was not counted.'
      : `${format.count(count)} double-fed sheets have been sent to the rear output tray during this batch and were not counted.`;
  return (
    <Callout icon="Warning" color="warning">
      {sent} Separate any sheets in the rear output tray and scan them again.
    </Callout>
  );
}
