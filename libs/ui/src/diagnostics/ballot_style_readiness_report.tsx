import {
  type BallotStyle,
  type Contest,
  type ElectionDefinition,
  getContests,
  getPrimaryElectionType,
  type PartyId,
} from '@votingworks/types';
import { assertDefined } from '@votingworks/basics';
import { format } from '@votingworks/utils';
import React from 'react';
import { styled } from '../styled.ts';
import { Font, H2, H3 } from '../typography.tsx';
import { SuccessIcon } from './icons.tsx';

export interface BallotStyleReadinessReportProps {
  electionDefinition: ElectionDefinition;
}

const BallotStyleInfoList = styled.div`
  display: flex;
  flex-direction: column;
  gap: 1.5rem;
  line-height: 1;
  padding-top: 0.5rem;
`;

const BallotStyleInfo = styled.div`
  max-width: 100%;
  break-inside: avoid;
`;

const BallotStyleInfoContent = styled.div`
  align-items: baseline;
  display: grid;
  gap: 0.5rem;
  grid-template-columns: max-content minmax(min-content, max-content);
  max-width: 100%;
`;

const BallotStyleDetailLabel = styled(Font)``;

interface BallotStyleDetailValuesProps {
  numColumns: number;
}

const BallotStyleDetailValues = styled.div<BallotStyleDetailValuesProps>`
  display: grid;
  flex-direction: column;
  gap: 0.5rem 1rem;
  grid-template-columns: repeat(
    ${(p) => p.numColumns},
    minmax(min-content, max-content)
  );
`;

interface BallotStyleDetailProps {
  label: string;
  numColumns?: number;
  values: string | string[];
}

function BallotStyleDetail(props: BallotStyleDetailProps) {
  const { label, numColumns, values } = props;

  return (
    <React.Fragment>
      <BallotStyleDetailLabel weight="bold">{label}:</BallotStyleDetailLabel>
      <BallotStyleDetailValues numColumns={numColumns || 1}>
        {Array.isArray(values)
          ? // oxlint-disable-next-line react/no-array-index-key
            values.map((value, i) => <span key={`${i}-${value}`}>{value}</span>)
          : values}
      </BallotStyleDetailValues>
    </React.Fragment>
  );
}

function getContestLabel(contest: Contest) {
  const prefix =
    contest.type === 'candidate' ? `[Vote for ${contest.seats}] ` : '';
  return `${prefix}${contest.title}`;
}

function sortCompareFn(a: string, b: string) {
  return a.localeCompare(b, undefined, { numeric: true });
}

export function BallotStyleReadinessReport(
  props: BallotStyleReadinessReportProps
): JSX.Element {
  const { electionDefinition } = props;
  const { election } = electionDefinition;

  const partyNames = Object.fromEntries(
    election.parties.map((p) => [p.id, p.fullName])
  );

  const districtNames = Object.fromEntries(
    election.districts.map((d) => [d.id, d.name])
  );

  const precinctNames = Object.fromEntries(
    election.precincts.map((p) => [p.id, p.name])
  );

  const partyLabelVisible = getPrimaryElectionType(election) === 'closed';

  return (
    <section>
      <H2>Ballot Styles</H2>
      <BallotStyleInfoList>
        {election.ballotStyles.map((b) => (
          <BallotStyleInfo key={b.id}>
            <H3>
              <SuccessIcon /> {b.id}
            </H3>
            <BallotStyleInfoContent>
              {partyLabelVisible && (
                <BallotStyleDetail
                  label="Party"
                  values={partyLabel(b, partyNames)}
                />
              )}
              <BallotStyleDetail
                label="Language"
                values={format.languageDisplayName({
                  languageCode: assertDefined(b.languages[0]),
                  displayLanguageCode: 'en',
                  style: 'long',
                })}
              />
              <BallotStyleDetail
                label="Districts"
                numColumns={3}
                values={b.districts
                  // oxlint-disable-next-line @typescript-eslint/no-non-null-assertion
                  .map((id) => districtNames[id]!)
                  .sort(sortCompareFn)}
              />
              <BallotStyleDetail
                label="Precincts"
                numColumns={3}
                values={b.precincts
                  // oxlint-disable-next-line @typescript-eslint/no-non-null-assertion
                  .map((id) => precinctNames[id]!)
                  .sort(sortCompareFn)}
              />
              <BallotStyleDetail
                label="Contests"
                numColumns={2}
                values={getContests({ ballotStyle: b, election }).map(
                  getContestLabel
                )}
              />
            </BallotStyleInfoContent>
          </BallotStyleInfo>
        ))}
      </BallotStyleInfoList>
    </section>
  );
}

function partyLabel(bs: BallotStyle, partyNames: Record<PartyId, string>) {
  if (!bs.partyId) return 'No Party';

  return assertDefined(
    partyNames[bs.partyId],
    `party '${bs.partyId}' not found for ballot style ${bs.id}`
  );
}
