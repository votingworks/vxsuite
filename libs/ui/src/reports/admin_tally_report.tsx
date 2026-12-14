import type {
  Admin,
  Contest,
  ElectionDefinition,
  Tabulation,
} from '@votingworks/types';
import { assert, assertDefined } from '@votingworks/basics';
import { isContestRedacted } from '@votingworks/utils';
import { ThemeProvider } from 'styled-components';
import {
  printedReportThemeFn,
  PrintedReport,
  TallyReportColumns,
} from './layout.tsx';
import { LogoMark } from '../logo_mark.tsx';
import { ContestResultsTable } from './contest_results_table.tsx';
import { TallyReportCardCounts } from './tally_report_card_counts.tsx';
import { CustomFilterSummary } from './custom_filter_summary.tsx';
import { type LabeledScannerBatch, prefixedTitle } from './utils.ts';
import { CertificationSignatures } from './certification_signatures.tsx';
import {
  ReportHeader,
  ReportTitle,
  ReportElectionInfo,
  TestModeReportBanner,
  ReportSubtitle,
  RedactedReportBanner,
} from './report_header.tsx';
import { ReportGeneratedMetadata } from './report_generated_metadata.tsx';

export interface AdminTallyReportProps {
  title: string;
  isOfficial: boolean;
  isTest: boolean;
  isForLogicAndAccuracyTesting?: boolean;
  testId?: string;
  electionDefinition: ElectionDefinition;
  electionPackageHash?: string;
  partyLabel?: string;
  contests: readonly Contest[];
  scannedElectionResults: Tabulation.ElectionResults;
  manualElectionResults?: Tabulation.ManualElectionResults;
  cardCountsOverride?: Tabulation.CardCounts;
  generatedAtTime?: Date;
  customFilter?: Admin.FrontendReportingFilter;
  scannerBatches?: LabeledScannerBatch[]; // Only needed when customFilter is present
  includeSignatureLines?: boolean;
  aggregateInsignificantWriteIns?: boolean;
  redactBelowBallotCount?: number;
}

export function AdminTallyReport({
  title,
  isOfficial,
  isTest,
  isForLogicAndAccuracyTesting,
  testId,
  electionDefinition,
  electionPackageHash,
  partyLabel,
  contests,
  scannedElectionResults,
  manualElectionResults,
  cardCountsOverride,
  generatedAtTime = new Date(),
  customFilter,
  scannerBatches,
  includeSignatureLines,
  aggregateInsignificantWriteIns,
  redactBelowBallotCount,
}: AdminTallyReportProps): JSX.Element {
  const { election } = electionDefinition;
  const cardCounts = cardCountsOverride ?? {
    ...scannedElectionResults.cardCounts,
    manual: manualElectionResults?.ballotCount,
  };
  const contestResults = contests.map((contest) => {
    const scannedContestResults =
      scannedElectionResults.contestResults[contest.id];
    assert(
      scannedContestResults,
      `missing scanned results for contest ${contest.id}`
    );
    const manualContestResults =
      manualElectionResults?.contestResults[contest.id];
    return {
      contest,
      scannedContestResults,
      manualContestResults,
      isRedacted: isContestRedacted({
        scannedContestResults,
        manualContestResults,
        redactBelowBallotCount,
      }),
    };
  });
  const reportTitle = prefixedTitle({
    isOfficial,
    isForLogicAndAccuracyTesting,
    title,
  });

  return (
    <ThemeProvider theme={printedReportThemeFn}>
      <PrintedReport data-testid={testId}>
        {isTest && <TestModeReportBanner />}
        <LogoMark />
        <ReportHeader>
          <ReportTitle>{reportTitle}</ReportTitle>
          {partyLabel && <ReportSubtitle>{partyLabel}</ReportSubtitle>}
          {customFilter && (
            <CustomFilterSummary
              electionDefinition={electionDefinition}
              scannerBatches={assertDefined(scannerBatches)}
              filter={customFilter}
            />
          )}
          <ReportElectionInfo election={election} />
          <ReportGeneratedMetadata
            generatedAtTime={generatedAtTime}
            electionDefinition={electionDefinition}
            electionPackageHash={electionPackageHash}
          />
          {includeSignatureLines && <CertificationSignatures />}
        </ReportHeader>
        {contestResults.some(({ isRedacted }) => isRedacted) && (
          <RedactedReportBanner
            minimumBallotCount={assertDefined(redactBelowBallotCount)}
          />
        )}
        <TallyReportColumns>
          <TallyReportCardCounts cardCounts={cardCounts} />
          {contestResults.map(
            ({
              contest,
              scannedContestResults,
              manualContestResults,
              isRedacted,
            }) => (
              <ContestResultsTable
                key={contest.id}
                election={election}
                contest={contest}
                scannedContestResults={scannedContestResults}
                manualContestResults={manualContestResults}
                aggregateInsignificantWriteIns={aggregateInsignificantWriteIns}
                redacted={isRedacted}
              />
            )
          )}
        </TallyReportColumns>
      </PrintedReport>
    </ThemeProvider>
  );
}
