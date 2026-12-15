import { Callout } from '@votingworks/ui';
import { format } from '@votingworks/utils';

interface Props {
  count: number;
}

/** Tells the operator to move sheets the batch didn't count back to the input tray. */
export function UncountedSheetsNotice({ count }: Props): JSX.Element {
  const sheets = count === 1 ? 'sheet' : `${format.count(count)} sheets`;
  const notCounted = count === 1 ? 'was not counted' : 'were not counted';
  const them = count === 1 ? 'it' : 'them';
  return (
    <Callout icon="Warning" color="warning">
      {`The ${sheets} scanned last ${notCounted}. Move ${them} from the top of the output tray to the input tray.`}
    </Callout>
  );
}
