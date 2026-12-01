import { ThemeProvider } from 'styled-components';
import {
  PrinterSection,
  type PrinterSectionProps,
} from './printer_section.tsx';
import { PrintedReport } from '../reports/layout.tsx';
import { makeTheme } from '../themes/make_theme.ts';
import { ReadinessReportHeader } from './report_header.tsx';
import {
  type ConfigurationSectionProps,
  ConfigurationSection,
  type PollingPlaceSectionProps,
  PollingPlaceSection,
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

type ReportContentsProps = ConfigurationSectionProps &
  PollingPlaceSectionProps &
  BatterySectionProps &
  StorageSectionProps &
  PrinterSectionProps;

export function PrintReadinessReportContents(
  props: ReportContentsProps
): JSX.Element {
  const { electionDefinition, pollingPlaceId } = props;
  const election = electionDefinition?.election;

  return (
    <ReportContents>
      <ConfigurationSection {...props}>
        <PollingPlaceSection
          election={election}
          pollingPlaceId={pollingPlaceId}
        />
      </ConfigurationSection>
      <BatterySection {...props} />
      <StorageSection {...props} />
      <PrinterSection {...props} />
    </ReportContents>
  );
}

export function PrintReadinessReport({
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
          reportType="VxPrint"
          generatedAtTime={generatedAtTime}
          machineId={machineId}
        />
        <PrintReadinessReportContents {...contentProps} />
      </PrintedReport>
    </ThemeProvider>
  );
}
