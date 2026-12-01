import { ThemeProvider } from 'styled-components';
import type { BooleanEnvironmentVariableName } from '@votingworks/utils';
import {
  ConfigurationSection,
  type ConfigurationSectionProps,
  PollingPlaceSection,
  type PollingPlaceSectionProps,
} from './configuration_section.tsx';
import { makeTheme } from '../themes/make_theme.ts';
import { PrintedReport } from '../reports/layout.tsx';
import { ReadinessReportHeader } from './report_header.tsx';
import {
  MarkScanDeviceDiagnosticSection,
  type MarkScanDeviceDiagnosticSectionProps,
} from './mark_scan_device_diagnostic_section.tsx';
import { ReportContents } from './components.ts';
import { DiagnosticSectionTitle } from './types.ts';
import {
  StorageSection,
  type StorageSectionProps,
} from './storage_section.tsx';

type NonpresentationalSectionProps = Omit<
  MarkScanDeviceDiagnosticSectionProps,
  'diagnosticType' | 'title'
>;

type HeadphoneInputSectionProps = Omit<
  NonpresentationalSectionProps,
  'isDeviceConnected'
>;

type UpsSectionProps = Omit<NonpresentationalSectionProps, 'isDeviceConnected'>;

type ReportContentsProps = ConfigurationSectionProps &
  PollingPlaceSectionProps &
  StorageSectionProps & {
    accessibleControllerProps: NonpresentationalSectionProps;
    isFeatureEnabled?: (f: BooleanEnvironmentVariableName) => boolean;
    paperHandlerProps: NonpresentationalSectionProps;
    patInputProps: NonpresentationalSectionProps;
    headphoneInputProps: HeadphoneInputSectionProps;
    upsProps: UpsSectionProps;
  };

export function MarkScanReadinessReportContents(
  props: ReportContentsProps
): JSX.Element {
  const {
    accessibleControllerProps,
    electionDefinition,
    headphoneInputProps,
    paperHandlerProps,
    patInputProps,
    pollingPlaceId,
    upsProps,
  } = props;
  const election = electionDefinition?.election;

  return (
    <ReportContents>
      <ConfigurationSection {...props}>
        <PollingPlaceSection
          election={election}
          pollingPlaceId={pollingPlaceId}
        />
      </ConfigurationSection>
      <StorageSection {...props} />
      <MarkScanDeviceDiagnosticSection
        {...accessibleControllerProps}
        diagnosticType="mark-scan-accessible-controller"
        title={DiagnosticSectionTitle.AccessibleController}
      />
      <MarkScanDeviceDiagnosticSection
        {...paperHandlerProps}
        diagnosticType="mark-scan-paper-handler"
        title={DiagnosticSectionTitle.PaperHandler}
      />
      <MarkScanDeviceDiagnosticSection
        {...patInputProps}
        diagnosticType="mark-scan-pat-input"
        title={DiagnosticSectionTitle.PatInput}
        connectedText="Available"
        notConnectedText="Not available"
      />
      <MarkScanDeviceDiagnosticSection
        {...headphoneInputProps}
        diagnosticType="mark-scan-headphone-input"
        title={DiagnosticSectionTitle.FrontHeadphoneInput}
      />
      <MarkScanDeviceDiagnosticSection
        {...upsProps}
        diagnosticType="uninterruptible-power-supply"
        title={DiagnosticSectionTitle.Ups}
        connectedText="Fully charged"
        notConnectedText="Not fully charged"
      />
    </ReportContents>
  );
}

export function MarkScanReadinessReport({
  generatedAtTime,
  machineId,
  ...contentProps
}: {
  generatedAtTime: Date;
  machineId: string;
} & ReportContentsProps): JSX.Element {
  return (
    <ThemeProvider
      theme={makeTheme({
        sizeMode: 'desktop',
        colorMode: 'desktop',
        screenType: 'builtIn',
      })}
    >
      <PrintedReport>
        <ReadinessReportHeader
          reportType="VxMarkScan"
          generatedAtTime={generatedAtTime}
          machineId={machineId}
        />
        <MarkScanReadinessReportContents {...contentProps} />
      </PrintedReport>
    </ThemeProvider>
  );
}
