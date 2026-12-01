import { ThemeProvider } from 'styled-components';
import { makeTheme } from '../themes/make_theme.ts';
import { PrintedReport } from '../reports/layout.tsx';
import { ReadinessReportHeader } from './report_header.tsx';
import {
  type ConfigurationSectionProps,
  ConfigurationSection,
  MarkThresholdsSection,
  type MarkThresholdsSectionProps,
  PollingPlaceSection,
  type PollingPlaceSectionProps,
} from './configuration_section.tsx';
import { ReportContents } from './components.ts';
import {
  ThermalPrinterSection,
  type ThermalPrinterSectionProps,
} from './thermal_printer_section.tsx';
import {
  StorageSection,
  type StorageSectionProps,
} from './storage_section.tsx';
import {
  ScanAudioSection,
  type ScanAudioSectionProps,
} from './scan_audio_section.tsx';
import {
  PrecinctScannerSection,
  type PrecinctScannerSectionProps,
} from './precinct_scanner_section.tsx';
import {
  UninterruptiblePowerSupplySection,
  type UpsSectionProps,
} from './uninterruptible_power_supply_section.tsx';

type ReportContentsProps = ConfigurationSectionProps &
  MarkThresholdsSectionProps &
  PollingPlaceSectionProps &
  StorageSectionProps &
  PrecinctScannerSectionProps &
  ThermalPrinterSectionProps &
  ScanAudioSectionProps &
  UpsSectionProps;

export function ScanReadinessReportContents(
  props: ReportContentsProps
): JSX.Element {
  const { electionDefinition, markThresholds, pollingPlaceId } = props;
  const election = electionDefinition?.election;

  return (
    <ReportContents>
      <ConfigurationSection {...props}>
        <PollingPlaceSection
          election={election}
          pollingPlaceId={pollingPlaceId}
        />
        <MarkThresholdsSection markThresholds={markThresholds} />
      </ConfigurationSection>
      <StorageSection {...props} />
      <PrecinctScannerSection {...props} />
      <ThermalPrinterSection {...props} />
      <ScanAudioSection {...props} />
      <UninterruptiblePowerSupplySection {...props} />
    </ReportContents>
  );
}

export function ScanReadinessReport({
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
          reportType="VxScan"
          generatedAtTime={generatedAtTime}
          machineId={machineId}
        />
        <ScanReadinessReportContents {...contentProps} />
      </PrintedReport>
    </ThemeProvider>
  );
}
