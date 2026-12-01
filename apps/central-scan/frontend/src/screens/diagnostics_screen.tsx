import {
  CentralScanReadinessReportContents,
  SaveReadinessReportButton,
  UpsDiagnosticModalButton,
} from '@votingworks/ui';
import styled from 'styled-components';
import { NavigationScreen } from '../navigation_screen.tsx';
import {
  getDiskSpaceSummary,
  getElectionRecord,
  getMostRecentScannerDiagnostic,
  getMostRecentUpsDiagnostic,
  getNetworkStatus,
  getStatus,
  getSystemSettings,
  getUsbDriveStatus,
  logMostRecentUpsDiagnosticOutcome,
  saveReadinessReport,
  systemCallApi,
} from '../api.ts';
import { NetworkSection } from '../components/network_section.tsx';
import { TestScanButton } from '../components/test_scan_button.tsx';

const PageLayout = styled.div`
  display: flex;
  flex-direction: row;
  justify-content: space-between;
  align-items: flex-start;
`;

export function DiagnosticsScreen(): JSX.Element {
  const statusQuery = getStatus.usePollingQuery();
  const electionRecordQuery = getElectionRecord.useQuery();
  const batteryInfoQuery = systemCallApi.getBatteryInfo.useQuery();
  const diskSpaceQuery = getDiskSpaceSummary.useQuery();
  const scannerDiagnosticRecordQuery =
    getMostRecentScannerDiagnostic.useQuery();
  const upsDiagnosticRecordQuery = getMostRecentUpsDiagnostic.useQuery();
  const logUpsDiagnosticOutcomeMutation =
    logMostRecentUpsDiagnosticOutcome.useMutation();
  const usbDriveStatusQuery = getUsbDriveStatus.usePollingQuery();
  const saveReadinessReportMutation = saveReadinessReport.useMutation();
  const systemSettings = getSystemSettings.useQuery();
  const networkStatusQuery = getNetworkStatus.usePollingQuery();

  if (
    !statusQuery.isSuccess ||
    !electionRecordQuery.isSuccess ||
    !batteryInfoQuery.isSuccess ||
    !diskSpaceQuery.isSuccess ||
    !scannerDiagnosticRecordQuery.isSuccess ||
    !upsDiagnosticRecordQuery.isSuccess ||
    !usbDriveStatusQuery.isSuccess ||
    !systemSettings.isSuccess ||
    !networkStatusQuery.isSuccess
  ) {
    return <NavigationScreen title="Diagnostics">{null}</NavigationScreen>;
  }

  const { isScannerAttached } = statusQuery.data;
  const { electionDefinition, electionPackageHash } =
    electionRecordQuery.data ?? {};
  const batteryInfo = batteryInfoQuery.data;
  const diskSpaceSummary = diskSpaceQuery.data;
  const scannerDiagnosticRecord =
    scannerDiagnosticRecordQuery.data ?? undefined;
  const upsDiagnosticRecord = upsDiagnosticRecordQuery.data ?? undefined;
  // @coverage-exclude
  const { markThresholds } = systemSettings.data ?? {};

  return (
    <NavigationScreen title="Diagnostics">
      <PageLayout>
        <div>
          <CentralScanReadinessReportContents
            // @coverage-defer
            batteryInfo={batteryInfo ?? undefined}
            diskSpaceSummary={diskSpaceSummary}
            isScannerAttached={isScannerAttached}
            mostRecentScannerDiagnostic={scannerDiagnosticRecord}
            mostRecentUpsDiagnostic={upsDiagnosticRecord}
            upsSectionAdditionalContents={
              <UpsDiagnosticModalButton
                logOutcome={logUpsDiagnosticOutcomeMutation.mutate}
                isLoading={logUpsDiagnosticOutcomeMutation.isLoading}
              />
            }
            electionDefinition={electionDefinition}
            electionPackageHash={electionPackageHash}
            markThresholds={markThresholds}
          />
          <TestScanButton />
          {networkStatusQuery.data.isEnabled && (
            <NetworkSection connection={networkStatusQuery.data.connection} />
          )}
        </div>
        <SaveReadinessReportButton
          usbDriveStatus={usbDriveStatusQuery.data}
          saveReadinessReportMutation={saveReadinessReportMutation}
        />
      </PageLayout>
    </NavigationScreen>
  );
}
