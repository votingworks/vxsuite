import React from 'react';
import { Button } from '@votingworks/ui';
import { getPrinterStatus, printTestPage } from '../../api.ts';
import { PrintTestPageModal } from './print_test_page_modal.tsx';

export function PrintTestPageButton(): JSX.Element | null {
  const printerStatusQuery = getPrinterStatus.useQuery();
  const printTestPageMutation = printTestPage.useMutation();

  function resetFlow() {
    printTestPageMutation.reset();
  }

  if (!printerStatusQuery.isSuccess) {
    return null;
  }

  const printerStatus = printerStatusQuery.data;

  return (
    <React.Fragment>
      <Button
        onPress={() => printTestPageMutation.mutate()}
        disabled={printerStatus.state !== 'idle'}
      >
        Print Test Page
      </Button>
      <PrintTestPageModal
        printTestPageMutation={printTestPageMutation}
        onClose={resetFlow}
      />
    </React.Fragment>
  );
}
