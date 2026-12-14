import { Callout } from '@votingworks/ui';

/** Tells the operator to put back the double-fed sheets the scanner stopped on and any sheets behind them. */
export function DoubleFeedStopNotice(): JSX.Element {
  return (
    <Callout icon="Warning" color="warning">
      The scanner stopped on sheets stuck together, which were not counted. Take
      them from the scanner’s output rollers or the top of the output tray,
      along with any sheets still inside the scanner, separate them, and put
      them in the input tray. If the scanner shows an error, clear it. Then
      continue scanning.
    </Callout>
  );
}
