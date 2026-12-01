import React, { useEffect, useState } from 'react';
import type { PrinterStatus } from '@votingworks/types';
import type { Optional } from '@votingworks/basics';
import {
  IPP_PRINTER_STATE_REASON_MESSAGES,
  getBlockingPrinterStateReason,
  parseHighestPriorityIppPrinterStateReason,
} from './utils/printer_state_reasons.ts';
import { Modal } from './modal.tsx';
import { Icons } from './icons.tsx';
import { P } from './typography.tsx';
import { Button } from './button.tsx';

function getPrinterBlockedReason(
  printerStatus?: PrinterStatus
): Optional<string> {
  if (
    printerStatus &&
    printerStatus.connected === true &&
    printerStatus.richStatus &&
    printerStatus.richStatus.state === 'stopped'
  ) {
    const reason = parseHighestPriorityIppPrinterStateReason(
      printerStatus.richStatus.stateReasons
    );

    // There can be 'other-error' blips without a specific message.
    // Don't show to avoid flickering.
    return reason === 'other' ? undefined : reason;
  }

  return undefined;
}

export function PrinterAlert({
  printerStatus,
}: {
  printerStatus?: PrinterStatus;
}): JSX.Element | null {
  const alertReason =
    (printerStatus && getBlockingPrinterStateReason(printerStatus)) ??
    getPrinterBlockedReason(printerStatus);
  const [dismissedReason, setDismissedReason] = useState<string>();

  useEffect(() => {
    if (!alertReason) {
      setDismissedReason(undefined);
    }
  }, [alertReason]);

  if (!alertReason || alertReason === dismissedReason) {
    return null;
  }

  return (
    <Modal
      title={
        <React.Fragment>
          <Icons.Warning color="warning" /> Printer Alert
        </React.Fragment>
      }
      content={<P>{IPP_PRINTER_STATE_REASON_MESSAGES[alertReason]}</P>}
      actions={
        <Button onPress={() => setDismissedReason(alertReason)}>Dismiss</Button>
      }
    />
  );
}
