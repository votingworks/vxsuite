import type React from 'react';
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
import { BallotStyleReadinessReport } from './ballot_style_readiness_report.tsx';

type ReportContentsProps = ConfigurationSectionProps &
  BatterySectionProps &
  StorageSectionProps &
  PrinterSectionProps & {
    /** On-screen-only network status section, not part of the printed report. */
    networkSectionUi?: React.ReactNode;
  };

export function AdminReadinessReportContents(
  props: ReportContentsProps
): JSX.Element {
  const { electionDefinition, networkSectionUi } = props;

  return (
    <ReportContents>
      <ConfigurationSection {...props} />
      <BatterySection {...props} />
      <StorageSection {...props} />
      <PrinterSection {...props} />
      {networkSectionUi}
      {electionDefinition && (
        <BallotStyleReadinessReport electionDefinition={electionDefinition} />
      )}
    </ReportContents>
  );
}

type ClientReportContentsProps = ConfigurationSectionProps &
  BatterySectionProps &
  StorageSectionProps & {
    /** On-screen-only network status section, not part of the printed report. */
    networkSectionUi?: React.ReactNode;
  };

// @coverage-defer
export function AdminClientReadinessReportContents(
  props: ClientReportContentsProps
): JSX.Element {
  const { electionDefinition, networkSectionUi } = props;

  return (
    <ReportContents>
      <ConfigurationSection {...props} />
      <BatterySection {...props} />
      <StorageSection {...props} />
      {networkSectionUi}
      {electionDefinition && (
        <BallotStyleReadinessReport electionDefinition={electionDefinition} />
      )}
    </ReportContents>
  );
}

export function AdminReadinessReport({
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
          reportType="VxAdmin"
          generatedAtTime={generatedAtTime}
          machineId={machineId}
        />
        <AdminReadinessReportContents {...contentProps} />
      </PrintedReport>
    </ThemeProvider>
  );
}
