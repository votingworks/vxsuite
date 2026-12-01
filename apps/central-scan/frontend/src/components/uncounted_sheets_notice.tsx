import { Callout } from '@votingworks/ui';
import { format } from '@votingworks/utils';

interface Props {
  count: number;
  ballot: 'this ballot' | 'the ballot that needed review';
}

/** Tells the operator to move sheets fed past a ballot that needed review back to the input tray. */
export function UncountedSheetsNotice({ count, ballot }: Props): JSX.Element {
  return (
    <Callout icon="Warning" color="warning">
      {count === 1
        ? `The sheet scanned after ${ballot} was not counted. Move it from the top of the output tray to the input tray.`
        : `The ${format.count(count)} sheets scanned after ${ballot} were not counted. Move them from the top of the output tray to the input tray.`}
    </Callout>
  );
}
