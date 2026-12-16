import { Callout } from '@votingworks/ui';

/** Tells the operator to put back the double-fed sheets the scanner stopped on and any sheets behind them. */
export function DoubleFeedStopNotice(): JSX.Element {
  return (
    <Callout icon="Warning" color="warning">
      Double-fed sheets were not counted. Take them from the output rollers or
      the top of the output tray, along with any sheets inside the scanner.
      Separate them and return them to the input tray. Clear any error on the
      scanner’s screen.
    </Callout>
  );
}
