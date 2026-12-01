import { ThemeProvider } from 'styled-components';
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
import {
  UninterruptiblePowerSupplySection,
  type UpsSectionProps,
} from './uninterruptible_power_supply_section.tsx';
import {
  PrinterSection,
  type PrinterSectionProps,
} from './printer_section.tsx';

type NonpresentationalSectionProps = Omit<
  MarkScanDeviceDiagnosticSectionProps,
  'diagnosticType' | 'title'
>;

type AudioDeviceInputProps = Omit<
  NonpresentationalSectionProps,
  'isDeviceConnected'
>;

interface ReportContentsProps
  extends
    ConfigurationSectionProps,
    PollingPlaceSectionProps,
    StorageSectionProps,
    PrinterSectionProps,
    UpsSectionProps {
  accessibleControllerProps: NonpresentationalSectionProps;
  patInputProps: NonpresentationalSectionProps;
  barcodeReaderProps: NonpresentationalSectionProps;
  headphoneInputProps: AudioDeviceInputProps;
  systemAudioProps: AudioDeviceInputProps;
}

// @coverage-defer: [TODO] add missing test suite
export function MarkReadinessReportContents(
  props: ReportContentsProps
): JSX.Element {
  const {
    accessibleControllerProps,
    electionDefinition,
    patInputProps,
    barcodeReaderProps,
    headphoneInputProps,
    pollingPlaceId,
    systemAudioProps,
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
      <PrinterSection {...props} />
      <MarkScanDeviceDiagnosticSection
        {...accessibleControllerProps}
        diagnosticType="mark-accessible-controller"
        title={DiagnosticSectionTitle.AccessibleController}
      />
      <MarkScanDeviceDiagnosticSection
        {...patInputProps}
        diagnosticType="mark-pat-input"
        title={DiagnosticSectionTitle.PatInput}
        connectedText="Available"
        notConnectedText="Not available"
      />
      <MarkScanDeviceDiagnosticSection
        {...barcodeReaderProps}
        diagnosticType="mark-barcode-reader"
        title={DiagnosticSectionTitle.BarcodeReader}
      />
      <MarkScanDeviceDiagnosticSection
        {...headphoneInputProps}
        diagnosticType="mark-headphone-input"
        title={DiagnosticSectionTitle.HeadphoneInput}
      />
      <MarkScanDeviceDiagnosticSection
        {...systemAudioProps}
        diagnosticType="mark-system-audio"
        title={DiagnosticSectionTitle.SystemAudio}
      />
      <UninterruptiblePowerSupplySection {...props} />
    </ReportContents>
  );
}

// @coverage-defer
export function MarkReadinessReport({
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
          reportType="VxMark"
          generatedAtTime={generatedAtTime}
          machineId={machineId}
        />
        <MarkReadinessReportContents {...contentProps} />
      </PrintedReport>
    </ThemeProvider>
  );
}
