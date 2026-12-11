import pluralize from 'pluralize';

import {
  type Election,
  getContestDistrictName,
  type Tabulation,
  type Contest,
} from '@votingworks/types';
import {
  format,
  getRedactedTallyReportCandidateRows,
  getTallyReportCandidateRows,
} from '@votingworks/utils';
import {
  throwIllegalValue,
  assert,
  type Optional,
  find,
} from '@votingworks/basics';
import { styled } from '../styled.ts';

import { ReportTable } from './layout.tsx';
import { Font } from '../typography.tsx';

const DistrictName = styled.p`
  margin-bottom: 0;
  font-size: 0.8em;
`;

const ContestTitle = styled.h3`
  margin-top: 0;
  margin-bottom: 0.2em;
`;

const ContestMetadata = styled.p`
  margin-top: -0.2em;
  margin-bottom: 0.2em;
  font-weight: 500;
  font-size: 0.8em;
`;

const MetadataLabel = styled.p`
  margin-top: 0;
  margin-bottom: 0.2em;
  font-size: 0.8em;
`;

const ContestContainer = styled.div`
  margin: 2.5em 0;
  break-inside: avoid;
`;

const ContestTable = styled(ReportTable)`
  width: 100%;
  height: 1px; /* mock height, allows TallyContainer to stretch to full height */

  & tr {
    height: 100%;
  }

  & tr.metadata {
    font-size: 0.75em;
  }

  & tr.metadata.last-metadata {
    border-bottom: 1px solid #e6e6e6;
  }

  & td {
    width: 1%;
    height: 100%;
    padding: 0.25em 0.625em;
    padding-right: 0;
    text-align: right;
  }

  & th {
    padding: 0 0.5em;
    text-align: right;
    font-weight: 400;

    &.option-label {
      padding: 0.25em 0.5em;
      line-height: 1;
    }

    &:first-child {
      padding-left: 0.25em;
      text-align: left;
      overflow-wrap: anywhere;
    }

    &:not(:first-child) {
      padding-right: 0;
    }
  }
`;

const Muted = styled.span`
  color: #808080;
`;

export const REDACTED_TALLY = '–';

function Tally({
  tally,
  redacted,
  muteZero,
}: {
  tally: number;
  redacted: boolean;
  muteZero?: boolean;
}): JSX.Element {
  if (redacted) {
    return <span>{REDACTED_TALLY}</span>;
  }
  if (muteZero && tally === 0) {
    return <Muted>{format.count(tally)}</Muted>;
  }
  return <span>{format.count(tally)}</span>;
}

function countLabel({
  count,
  noun,
  redacted,
}: {
  count: number;
  noun: string;
  redacted: boolean;
}): string {
  if (redacted) {
    return `${REDACTED_TALLY} ${pluralize(noun)}`;
  }
  return `${format.count(count)} ${pluralize(noun, count)}`;
}

function ContestOptionRow({
  testId,
  optionLabel,
  scannedTally,
  showManualTally,
  manualTally,
  redacted,
}: {
  testId: string;
  optionLabel: string;
  scannedTally: number;
  showManualTally: boolean;
  manualTally: number;
  redacted: boolean;
}): JSX.Element {
  if (showManualTally) {
    return (
      <tr data-testid={testId}>
        <th className="option-label">{optionLabel.replace('-', '‑')}</th>
        <td>
          <Tally tally={scannedTally} redacted={redacted} />
        </td>
        <td>
          <Tally tally={manualTally} redacted={redacted} muteZero />
        </td>
        <td>
          <strong>
            <Tally tally={scannedTally + manualTally} redacted={redacted} />
          </strong>
        </td>
      </tr>
    );
  }

  return (
    <tr data-testid={testId}>
      <th colSpan={3}>{optionLabel}</th>
      <td>
        <Tally tally={scannedTally} redacted={redacted} />
      </td>
    </tr>
  );
}

function ContestMetadataRow({
  label,
  scannedTally,
  manualTally,
  redacted,
  isLast,
}: {
  label: string;
  scannedTally: number;
  manualTally: number;
  redacted: boolean;
  isLast?: boolean;
}): JSX.Element {
  return (
    <tr className={`metadata ${isLast ? '' : 'last-metadata'}`}>
      <th>
        <em>{label}</em>
      </th>
      <td>
        <Tally tally={scannedTally} redacted={redacted} />
      </td>
      <td>
        <Tally tally={manualTally} redacted={redacted} muteZero />
      </td>
      <td>
        <strong>
          <Tally tally={scannedTally + manualTally} redacted={redacted} />
        </strong>
      </td>
    </tr>
  );
}

interface Props {
  election: Election;
  contest: Contest;
  scannedContestResults: Tabulation.ContestResults;
  manualContestResults?: Tabulation.ContestResults;
  aggregateInsignificantWriteIns?: boolean;
  redacted?: boolean;
}

// oxlint-disable-next-line vx/gts-no-return-type-only-generics
function assertIsOptional<T>(_value?: unknown): asserts _value is Optional<T> {
  // noop
}

export function ContestResultsTable({
  election,
  contest,
  scannedContestResults,
  manualContestResults,
  aggregateInsignificantWriteIns = true,
  redacted = false,
}: Props): JSX.Element {
  // When there are manual results, the metadata is included as table rows
  // rather than as an above table caption.
  const contestTableRows: JSX.Element[] = manualContestResults
    ? [
        <tr className="metadata header" key={`${contest.id}-header`}>
          <th> </th>
          <th>scanned</th>
          <th data-testid="contest-manual-results">manual</th>
          <th>
            <strong>total</strong>
          </th>
        </tr>,
        <ContestMetadataRow
          label="Ballots Cast"
          key={`${contest.id}-ballots-cast`}
          scannedTally={scannedContestResults.ballots}
          manualTally={manualContestResults.ballots}
          redacted={redacted}
        />,
        <ContestMetadataRow
          label="Overvotes"
          key={`${contest.id}-overvotes`}
          scannedTally={scannedContestResults.overvotes}
          manualTally={manualContestResults.overvotes}
          redacted={redacted}
        />,
        <ContestMetadataRow
          label="Undervotes"
          key={`${contest.id}-undervotes`}
          scannedTally={scannedContestResults.undervotes}
          manualTally={manualContestResults.undervotes}
          redacted={redacted}
          isLast
        />,
      ]
    : [];

  const hasManualResults = Boolean(manualContestResults);

  switch (contest.type) {
    case 'candidate': {
      assert(scannedContestResults.contestType === 'candidate');
      assertIsOptional<Tabulation.CandidateContestResults>(
        manualContestResults
      );
      const candidateReportTallies = redacted
        ? getRedactedTallyReportCandidateRows(contest)
        : getTallyReportCandidateRows({
            contest,
            scannedContestResults,
            manualContestResults,
            aggregateInsignificantWriteIns,
          });
      for (const candidateReportTally of candidateReportTallies) {
        const key = `${contest.id}-${candidateReportTally.id}`;
        contestTableRows.push(
          <ContestOptionRow
            key={key}
            testId={key}
            optionLabel={candidateReportTally.name}
            scannedTally={candidateReportTally.scannedTally}
            manualTally={candidateReportTally.manualTally}
            showManualTally={hasManualResults}
            redacted={redacted}
          />
        );
      }
      break;
    }
    case 'yesno': {
      assert(scannedContestResults.contestType === 'yesno');
      assertIsOptional<Tabulation.YesNoContestResults>(manualContestResults);
      for (const option of contest.options) {
        const key = `${contest.id}-${option.id}`;
        contestTableRows.push(
          <ContestOptionRow
            key={key}
            testId={key}
            optionLabel={option.label}
            // @coverage-defer
            scannedTally={scannedContestResults.tallies[option.id] ?? 0}
            manualTally={manualContestResults?.tallies[option.id] ?? 0}
            showManualTally={hasManualResults}
            redacted={redacted}
          />
        );
      }
      break;
    }
    case 'straight-party': {
      assert(scannedContestResults.contestType === 'straight-party');
      assertIsOptional<Tabulation.StraightPartyContestResults>(
        manualContestResults
      );
      for (const partyId of contest.optionIds) {
        const key = `${contest.id}-${partyId}`;
        contestTableRows.push(
          <ContestOptionRow
            key={key}
            testId={key}
            optionLabel={
              find(election.parties, (party) => party.id === partyId).fullName
            }
            // oxlint-disable-next-line @typescript-eslint/no-non-null-assertion
            scannedTally={scannedContestResults.tallies[partyId]!}
            manualTally={manualContestResults?.tallies[partyId] ?? 0}
            showManualTally={hasManualResults}
            redacted={redacted}
          />
        );
      }
      break;
    }
    default: {
      throwIllegalValue(contest);
    }
  }

  return (
    <ContestContainer data-testid={`results-table-${contest.id}`}>
      <DistrictName>{getContestDistrictName(election, contest)}</DistrictName>
      <ContestTitle>{contest.title}</ContestTitle>
      {contest.type === 'candidate' && (
        <ContestMetadata>
          Vote for {contest.seats}
          {contest.type === 'candidate' && contest.termDescription && (
            <span> • {contest.termDescription}</span>
          )}
        </ContestMetadata>
      )}
      {!hasManualResults && (
        <MetadataLabel>
          <Font noWrap>
            {countLabel({
              count: scannedContestResults.ballots,
              noun: 'ballots',
              redacted,
            })}{' '}
            cast /
          </Font>{' '}
          <Font noWrap>
            {' '}
            {countLabel({
              count: scannedContestResults.overvotes,
              noun: 'overvotes',
              redacted,
            })}{' '}
            /
          </Font>{' '}
          <Font noWrap>
            {' '}
            {countLabel({
              count: scannedContestResults.undervotes,
              noun: 'undervotes',
              redacted,
            })}
          </Font>
        </MetadataLabel>
      )}
      <ContestTable>
        <tbody>{contestTableRows}</tbody>
      </ContestTable>
    </ContestContainer>
  );
}
