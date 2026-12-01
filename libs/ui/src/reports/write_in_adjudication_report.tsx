import type {
  Contest,
  CandidateContest,
  ElectionDefinition,
  Tabulation,
} from '@votingworks/types';
import { ThemeProvider } from 'styled-components';
import { unique } from '@votingworks/basics';
import { CachedElectionLookups } from '@votingworks/utils';
import {
  printedReportThemeFn,
  PrintedReport,
  TallyReportColumns,
} from './layout.tsx';
import { LogoMark } from '../logo_mark.tsx';
import { ContestWriteInSummaryTable } from './contest_write_in_summary_table.tsx';
import { prefixedTitle } from './utils.ts';
import {
  ReportElectionInfo,
  ReportHeader,
  ReportSubtitle,
  ReportTitle,
  TestModeReportBanner,
} from './report_header.tsx';
import { ReportGeneratedMetadata } from './report_generated_metadata.tsx';
import { CertificationSignatures } from './certification_signatures.tsx';

function getEmptyContestWriteInSummary(
  contest: Contest
): Tabulation.ContestWriteInSummary {
  return {
    contestId: contest.id,
    totalTally: 0,
    pendingTally: 0,
    invalidTally: 0,
    candidateTallies: {},
  };
}

export interface WriteInAdjudicationReportProps {
  electionDefinition: ElectionDefinition;
  electionPackageHash: string;
  electionWriteInSummary: Tabulation.ElectionWriteInSummary;
  generatedAtTime: Date;
  isOfficial: boolean;
  isTest: boolean;
  showZeroTallyCandidates?: boolean;
  includeSignatureLines?: boolean;
}

export function WriteInAdjudicationReport({
  electionDefinition,
  electionPackageHash,
  electionWriteInSummary,
  generatedAtTime,
  isOfficial,
  isTest,
  showZeroTallyCandidates,
  includeSignatureLines,
}: WriteInAdjudicationReportProps): JSX.Element {
  const { election } = electionDefinition;
  const allWriteInContests = election.contests.filter(
    (c): c is CandidateContest => c.type === 'candidate' && c.allowWriteIns
  );

  // treating `undefined` as "none" here
  const relevantPartyIds = unique(allWriteInContests.map((c) => c.partyId));

  return (
    // must wrap in theme so it's available in printing environment
    <ThemeProvider theme={printedReportThemeFn}>
      <div data-testid="write-in-tally-report">
        {relevantPartyIds.map((partyId) => {
          const partyLabel =
            election.type !== 'primary'
              ? undefined
              : partyId
                ? CachedElectionLookups.getPartyById(
                    electionDefinition,
                    partyId
                  ).fullName
                : 'Nonpartisan Contests';
          const partyWriteInContests = allWriteInContests.filter(
            (c) => c.partyId === partyId
          );
          const sectionKey = partyId || 'none';

          return (
            <PrintedReport
              key={sectionKey}
              data-testid={`write-in-tally-report-${sectionKey}`}
            >
              {isTest && <TestModeReportBanner />}
              <LogoMark />
              <ReportHeader>
                <ReportTitle>
                  {prefixedTitle({
                    isOfficial,
                    title: `Write‑In Adjudication Report`,
                  })}
                </ReportTitle>
                {partyLabel && <ReportSubtitle>{partyLabel}</ReportSubtitle>}
                <ReportElectionInfo election={election} />
                <ReportGeneratedMetadata
                  generatedAtTime={generatedAtTime}
                  electionDefinition={electionDefinition}
                  electionPackageHash={electionPackageHash}
                />
                {includeSignatureLines && <CertificationSignatures />}
              </ReportHeader>
              <TallyReportColumns>
                {partyWriteInContests.map((contest) => (
                  <ContestWriteInSummaryTable
                    key={contest.id}
                    election={election}
                    contestWriteInSummary={
                      electionWriteInSummary.contestWriteInSummaries[
                        contest.id
                      ] || getEmptyContestWriteInSummary(contest)
                    }
                    showZeroTallyCandidates={showZeroTallyCandidates}
                  />
                ))}
              </TallyReportColumns>
            </PrintedReport>
          );
        })}
      </div>
    </ThemeProvider>
  );
}
