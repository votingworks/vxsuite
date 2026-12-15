import { Callout } from '@votingworks/ui';
import { format } from '@votingworks/utils';

interface Props {
  count: number;
}

/** Tells the operator to rescan the double-fed sheets the scanner sent to its rear output tray. */
export function EjectedDoubleFeedsNotice({ count }: Props): JSX.Element {
  const sent =
    count === 1
      ? '1 double feed was sent to the rear output tray and not counted.'
      : `${format.count(count)} double feeds were sent to the rear output tray and not counted.`;
  return (
    <Callout icon="Warning" color="warning">
      {sent} Separate the sheets and scan them again.
    </Callout>
  );
}
