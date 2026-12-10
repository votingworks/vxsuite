import { iter } from '@votingworks/basics';
import {
  type ElectionDefinition,
  type ElectionRegisteredVoterCountsByParty,
  isPrecinctCount,
  type PartyId,
  type PrecinctRegisteredVoterCountByPartyEntry,
  type RegisteredVoterCount,
  Tabulation,
} from '@votingworks/types';
import {
  getBallotCount,
  getRegisteredVoterCountParties,
} from '@votingworks/utils';
import { ThemeProvider } from 'styled-components';
import React from 'react';
import { styled } from '../styled.ts';
import {
  PrintedReport,
  printedReportThemeFn,
  reportColors,
} from './layout.tsx';
import { LogoMark } from '../logo_mark.tsx';
import { prefixedTitle } from './utils.ts';
import {
  ReportElectionInfo,
  ReportHeader,
  ReportTitle,
  TestModeReportBanner,
} from './report_header.tsx';
import { ReportGeneratedMetadata } from './report_generated_metadata.tsx';
import { CertificationSignatures } from './certification_signatures.tsx';

const EM_DASH = '—';

const TurnoutGrid = styled.div`
  width: 7.5in;
  display: grid;
  grid-template-columns: 1fr max-content max-content max-content;
  break-inside: auto;
  font-size: 14px;

  span {
    border-bottom: 0.5px solid #ddd;
    padding: 0.25em 0.5em 0.25em 0.25em;
    white-space: nowrap;
    overflow-x: hidden;
    text-overflow: ellipsis;
  }

  span:nth-child(4n + 2),
  span:nth-child(4n + 3),
  span:nth-child(4n + 4) {
    border-left: 1px solid #ddd;
    text-align: right;
  }

  /* row striping on data rows */
  span.striping:nth-child(8n + 1),
  span.striping:nth-child(8n + 2),
  span.striping:nth-child(8n + 3),
  span.striping:nth-child(8n + 4) {
    background-color: #f5f5f5;

    @media print {
      background-color: ${reportColors.container};
    }
  }

  .bold {
    font-weight: 500;
  }

  .header {
    font-weight: 600;
    border-bottom-width: 2px;
  }

  .thicker-top-border {
    border-top: 1.5px solid #ddd;
  }

  .no-bottom-border {
    border-bottom: none;
  }

  .sub-row {
    padding-left: 1.5em;
  }
`;

const NONPARTISAN_KEY = 'nonpartisan';

interface TurnoutCounts {
  readonly ballotsCast?: number;
  readonly registeredVoters: number;
}

interface TurnoutSubRow extends TurnoutCounts {
  readonly key: string;
  readonly name: string;
}

interface SubRowColumn {
  readonly key: string;
  readonly name: string;
  readonly countBallots: boolean;
  readonly registeredVoters: (count: RegisteredVoterCount) => number;
}

function listCounts(
  entry: PrecinctRegisteredVoterCountByPartyEntry
): RegisteredVoterCount[] {
  return isPrecinctCount(entry) ? [entry] : Object.values(entry.splits);
}

function ballotPartyKey(partyId?: PartyId | Tabulation.NoPartyId): string {
  return partyId === undefined || Tabulation.isNoPartyId(partyId)
    ? NONPARTISAN_KEY
    : partyId;
}

function formatTurnoutPercent({
  ballotsCast,
  registeredVoters,
}: TurnoutCounts): string {
  if (ballotsCast === undefined || registeredVoters === 0) return EM_DASH;
  return `${((ballotsCast / registeredVoters) * 100).toFixed(1)}%`;
}

interface TurnoutRowProps {
  readonly name: string;
  readonly counts: TurnoutCounts;
  readonly className: string;
  readonly nameClassName?: string;
}

function TurnoutRow({
  name,
  counts,
  className,
  nameClassName = '',
}: TurnoutRowProps): JSX.Element {
  return (
    <React.Fragment>
      <span className={`${className} ${nameClassName}`}>{name}</span>
      <span className={className}>
        {counts.ballotsCast?.toLocaleString() ?? EM_DASH}
      </span>
      <span className={className}>
        {counts.registeredVoters.toLocaleString()}
      </span>
      <span className={className}>{formatTurnoutPercent(counts)}</span>
    </React.Fragment>
  );
}

export interface VoterTurnoutReportProps {
  electionDefinition: ElectionDefinition;
  electionPackageHash: string;
  isOfficial: boolean;
  isTest: boolean;
  cardCountsList: Tabulation.GroupList<Tabulation.CardCounts>;
  registeredVoterCounts: ElectionRegisteredVoterCountsByParty;
  /**
   * Whether to break each row out by party. Requires card counts grouped by
   * party and registered voter counts broken out by party.
   */
  breakOutByParty?: boolean;
  generatedAtTime: Date;
  includeSignatureLines?: boolean;
}

export function VoterTurnoutReport({
  electionDefinition,
  electionPackageHash,
  isOfficial,
  isTest,
  cardCountsList,
  registeredVoterCounts,
  breakOutByParty = false,
  generatedAtTime,
  includeSignatureLines,
}: VoterTurnoutReportProps): JSX.Element {
  const { election } = electionDefinition;
  const title = prefixedTitle({ isOfficial, title: 'Voter Turnout Report' });

  const ballotsByPrecinct = new Map<string, Map<string, number>>();
  for (const group of cardCountsList) {
    // @coverage-defer
    if (group.precinctId) {
      const ballotsByParty =
        ballotsByPrecinct.get(group.precinctId) ?? new Map<string, number>();
      const partyKey = ballotPartyKey(group.partyId);
      ballotsByParty.set(
        partyKey,
        (ballotsByParty.get(partyKey) ?? 0) + getBallotCount(group)
      );
      ballotsByPrecinct.set(group.precinctId, ballotsByParty);
    }
  }

  const allCounts = Object.values(registeredVoterCounts).flatMap(listCounts);
  const subRowColumns: SubRowColumn[] = breakOutByParty
    ? [
        ...getRegisteredVoterCountParties(election).map(
          (party): SubRowColumn => ({
            key: party.id,
            name: party.name,
            countBallots: true,
            registeredVoters: (count) => count.byParty?.[party.id] ?? 0,
          })
        ),
        ...(allCounts.some((count) => count.nonpartisan !== undefined)
          ? [
              {
                key: NONPARTISAN_KEY,
                name: 'Nonpartisan',
                countBallots: election.ballotStyles.some(
                  (ballotStyle) => ballotStyle.partyId === undefined
                ),
                registeredVoters: (count: RegisteredVoterCount) =>
                  count.nonpartisan ?? 0,
              },
            ]
          : []),
      ]
    : [];

  function subRows(
    ballotsByParty: ReadonlyMap<string, number>,
    counts: readonly RegisteredVoterCount[]
  ): TurnoutSubRow[] {
    return subRowColumns.map((column) => ({
      key: column.key,
      name: column.name,
      ballotsCast: column.countBallots
        ? (ballotsByParty.get(column.key) ?? 0)
        : undefined,
      registeredVoters: iter(counts).map(column.registeredVoters).sum(),
    }));
  }

  const rows = election.precincts.map((precinct) => {
    const ballotsByParty =
      ballotsByPrecinct.get(precinct.id) ?? new Map<string, number>();
    // oxlint-disable-next-line @typescript-eslint/no-non-null-assertion
    const counts = listCounts(registeredVoterCounts[precinct.id]!);
    return {
      precinct,
      ballotsCast: iter(ballotsByParty.values()).sum(),
      rv: iter(counts)
        .map((count) => count.total)
        .sum(),
      subRows: subRows(ballotsByParty, counts),
    };
  });

  const allBallotsByParty = new Map<string, number>();
  for (const ballotsByParty of ballotsByPrecinct.values()) {
    for (const [partyKey, ballots] of ballotsByParty) {
      allBallotsByParty.set(
        partyKey,
        (allBallotsByParty.get(partyKey) ?? 0) + ballots
      );
    }
  }
  const totalCounts: TurnoutCounts = {
    ballotsCast: iter(rows)
      .map((row) => row.ballotsCast)
      .sum(),
    registeredVoters: iter(rows)
      .map((row) => row.rv)
      .sum(),
  };
  const totalSubRows = subRows(allBallotsByParty, allCounts);

  return (
    <ThemeProvider theme={printedReportThemeFn}>
      <PrintedReport data-testid="voter-turnout-report">
        {isTest && <TestModeReportBanner />}
        <LogoMark />
        <ReportHeader style={{ marginBottom: '1em' }}>
          <ReportTitle>{title}</ReportTitle>
          <ReportElectionInfo election={election} />
          <ReportGeneratedMetadata
            generatedAtTime={generatedAtTime}
            electionDefinition={electionDefinition}
            electionPackageHash={electionPackageHash}
          />
          {includeSignatureLines && <CertificationSignatures />}
        </ReportHeader>
        <TurnoutGrid data-testid="turnout-grid">
          <span className="header">Precinct</span>
          <span className="header">Ballots Cast</span>
          <span className="header">Registered Voters</span>
          <span className="header">Turnout</span>

          {rows.map((row) => (
            <React.Fragment key={row.precinct.id}>
              <TurnoutRow
                name={row.precinct.name}
                counts={{
                  ballotsCast: row.ballotsCast,
                  registeredVoters: row.rv,
                }}
                className="striping"
              />
              {row.subRows.map((subRow) => (
                <TurnoutRow
                  key={subRow.key}
                  name={subRow.name}
                  counts={subRow}
                  className="striping"
                  nameClassName="sub-row"
                />
              ))}
            </React.Fragment>
          ))}
          <TurnoutRow
            name="Total"
            counts={totalCounts}
            className={`bold thicker-top-border${
              totalSubRows.length === 0 ? ' no-bottom-border' : ''
            }`}
          />
          {totalSubRows.map((subRow, index) => (
            <TurnoutRow
              key={subRow.key}
              name={subRow.name}
              counts={subRow}
              className={
                index === totalSubRows.length - 1 ? 'no-bottom-border' : ''
              }
              nameClassName="sub-row"
            />
          ))}
        </TurnoutGrid>
      </PrintedReport>
    </ThemeProvider>
  );
}
