import { ThemeProvider } from 'styled-components';
import {
  CentralScannerSection,
  type CentralScannerSectionProps,
} from './central_scanner_section.tsx';
import { makeTheme } from '../themes/make_theme.ts';
import { PrintedReport } from '../reports/layout.tsx';
import { ReadinessReportHeader } from './report_header.tsx';
import {
  type ConfigurationSectionProps,
  ConfigurationSection,
  AllBallotStylesSection,
  MarkThresholdsSection,
  type MarkThresholdsSectionProps,
} from './configuration_section.tsx';
import { ReportContents } from './components.ts';
import {
  BatterySection,
  type BatterySectionProps,
} from './battery_section.tsx';
import {
  StorageSection,
  type StorageSectionProps,
} from './storage_section.tsx';
import {
  UninterruptiblePowerSupplySection,
  type UpsSectionProps,
} from './uninterruptible_power_supply_section.tsx';

type ReportContentsProps = ConfigurationSectionProps &
  MarkThresholdsSectionProps &
  BatterySectionProps &
  StorageSectionProps &
  CentralScannerSectionProps &
  UpsSectionProps;

export function CentralScanReadinessReportContents(
  props: ReportContentsProps
): JSX.Element {
  const { electionDefinition, markThresholds } = props;

  return (
    <ReportContents>
      <ConfigurationSection {...props}>
        <AllBallotStylesSection election={electionDefinition?.election} />
        <MarkThresholdsSection markThresholds={markThresholds} />
      </ConfigurationSection>
      <BatterySection {...props} />
      <StorageSection {...props} />
      <UninterruptiblePowerSupplySection {...props} />
      <CentralScannerSection {...props} />
    </ReportContents>
  );
}

export function CentralScanReadinessReport({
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
          reportType="VxCentralScan"
          generatedAtTime={generatedAtTime}
          machineId={machineId}
        />
        <CentralScanReadinessReportContents {...contentProps} />
      </PrintedReport>
    </ThemeProvider>
  );
}
