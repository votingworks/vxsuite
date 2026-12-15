import { format } from '@votingworks/utils';
import type { Election } from '@votingworks/types';
import type React from 'react';
import { styled } from '../styled.ts';
import { Font } from '../typography.tsx';
import { Icons } from '../icons.tsx';
import { Box } from './layout.tsx';

export const ReportHeader = styled.div`
  p {
    margin-top: 0;
    margin-bottom: 0.25em;
  }
`;

export const ReportTitle = styled.h1`
  margin-top: 0;
  margin-bottom: 0.5em;
`;

export const ReportSubtitle = styled.h2`
  margin-top: -0.25em;
  margin-bottom: 0.5em;
`;

export function ReportElectionInfo({
  election,
}: {
  election: Election;
}): JSX.Element {
  const electionDate = format.localeDate(
    election.date.toMidnightDatetimeWithSystemTimezone()
  );
  return (
    <p>
      <Font weight="bold">
        {election.title}, {electionDate}, {election.jurisdiction.name},{' '}
        {election.state}
      </Font>
    </p>
  );
}

export const ReportMetadata = styled.p<{ wrapItems?: boolean }>`
  display: flex;
  flex-wrap: ${({ wrapItems }) => (wrapItems ? 'wrap' : 'nowrap')};
  gap: ${({ wrapItems }) => (wrapItems ? '0.25em 1.5em' : '0 1em')};

  > * {
    white-space: nowrap;
  }
`;

export function LabeledValue({
  label,
  value,
}: {
  label: string;
  value: React.ReactNode;
}): JSX.Element {
  return (
    <span>
      <Font weight="bold">{label}:</Font> {value}
    </span>
  );
}

const ReportBannerContainer = styled(Box)`
  padding: 1em;
  margin-bottom: 1em;

  h2 {
    margin-top: 0;
    margin-bottom: 0.5em;
  }
`;

export function TestModeReportBanner({
  overrideText,
}: {
  overrideText?: string;
}): JSX.Element {
  return (
    <ReportBannerContainer>
      <h2>
        <Icons.Warning /> Test Report
      </h2>
      {overrideText ??
        'This report was generated using test ballots and does not contain actual election results.'}
    </ReportBannerContainer>
  );
}

const RedactedReportBannerContainer = styled(ReportBannerContainer)`
  margin-top: 1em;
`;

export function RedactedReportBanner({
  minimumBallotCount,
}: {
  minimumBallotCount: number;
}): JSX.Element {
  return (
    <RedactedReportBannerContainer data-testid="redacted-report-banner">
      <h2>
        <Icons.Info /> Results Redacted
      </h2>
      Contests with fewer than {format.count(minimumBallotCount)} ballots are
      redacted.
    </RedactedReportBannerContainer>
  );
}
