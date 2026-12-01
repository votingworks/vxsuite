import { Callout } from '@votingworks/ui';
import { format } from '@votingworks/utils';

interface Props {
  count: number;
}

/** Tells the operator to move sheets fed past a ballot that needed review back to the input tray. */
export function UncountedSheetsNotice({ count }: Props): JSX.Element {
  return (
    <Callout icon="Warning" color="warning">
      {count === 1
        ? 'The sheet scanned after the ballot that needed review was not counted. Move it from the top of the output tray to the input tray.'
        : `The ${format.count(count)} sheets scanned after the ballot that needed review were not counted. Move them from the top of the output tray to the input tray.`}
    </Callout>
  );
}
