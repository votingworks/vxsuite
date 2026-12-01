import { Admin, type ElectionDefinition, Tabulation } from '@votingworks/types';

import { CachedElectionLookups } from '@votingworks/utils';

import pluralize from 'pluralize';
import { styled } from '../styled.ts';
import { Font } from '../typography.tsx';
import {
  getBallotStyleLabel,
  getBatchLabel,
  getScannerLabel,
  type LabeledScannerBatch,
} from './utils.ts';
import { Box } from './layout.tsx';

interface Props {
  electionDefinition: ElectionDefinition;
  scannerBatches: LabeledScannerBatch[];
  filter: Admin.FrontendReportingFilter;
}

const FilterContainer = styled(Box)`
  margin-bottom: 0.5em;
`;

const FilterDisplayRow = styled.p`
  margin: 0;

  &:last-child {
    margin-bottom: 0;
  }
`;

export function CustomFilterSummary({
  electionDefinition,
  scannerBatches,
  filter,
}: Props): JSX.Element {
  return (
    <FilterContainer data-testid="custom-filter-summary">
      {filter.votingMethods && (
        <FilterDisplayRow>
          <Font weight="semiBold">
            {pluralize('Voting Method', filter.votingMethods.length)}:
          </Font>{' '}
          {filter.votingMethods
            .map(
              (votingMethod) => Tabulation.VOTING_METHOD_LABELS[votingMethod]
            )
            .join(', ')}
        </FilterDisplayRow>
      )}
      {filter.precinctIds && (
        <FilterDisplayRow>
          <Font weight="semiBold">
            {pluralize('Precinct', filter.precinctIds.length)}:
          </Font>{' '}
          {filter.precinctIds
            .map(
              (precinctId) =>
                CachedElectionLookups.getPrecinctById(
                  electionDefinition,
                  precinctId
                ).name
            )
            .join(', ')}
        </FilterDisplayRow>
      )}
      {filter.ballotStyleGroupIds && (
        <FilterDisplayRow>
          <Font weight="semiBold">
            {pluralize('Ballot Style', filter.ballotStyleGroupIds.length)}:
          </Font>{' '}
          {filter.ballotStyleGroupIds
            .map((ballotStyleGroupId) =>
              getBallotStyleLabel(
                electionDefinition.election,
                ballotStyleGroupId
              )
            )
            .join(' • ')}
        </FilterDisplayRow>
      )}
      {filter.scannerIds && (
        <FilterDisplayRow>
          <Font weight="semiBold">
            {pluralize('Scanner', filter.scannerIds.length)}:
          </Font>{' '}
          {filter.scannerIds.map(getScannerLabel).join(', ')}
        </FilterDisplayRow>
      )}
      {filter.batchIds && (
        <FilterDisplayRow>
          <Font weight="semiBold">
            {pluralize('Batch', filter.batchIds.length)}:
          </Font>{' '}
          {filter.batchIds
            .map((batchId) => getBatchLabel(batchId, scannerBatches))
            .join(', ')}
        </FilterDisplayRow>
      )}
      {filter.adjudicationFlags && (
        <FilterDisplayRow>
          <Font weight="semiBold">
            {pluralize('Adjudication Status', filter.adjudicationFlags.length)}:
          </Font>{' '}
          {filter.adjudicationFlags
            .map((flag) => Admin.ADJUDICATION_FLAG_LABELS[flag])
            .join(', ')}
        </FilterDisplayRow>
      )}
      {filter.reportingStatus && (
        <FilterDisplayRow>
          <Font weight="semiBold">Reporting Status:</Font>{' '}
          {Admin.REPORTING_STATUS_LABELS[filter.reportingStatus]}
        </FilterDisplayRow>
      )}
      {filter.districtIds && (
        <FilterDisplayRow>
          <Font weight="semiBold">
            {pluralize('District', filter.districtIds.length)}:
          </Font>{' '}
          {filter.districtIds
            .map(
              (districtId) =>
                CachedElectionLookups.getDistrictById(
                  electionDefinition,
                  districtId
                ).name
            )
            .join(', ')}
        </FilterDisplayRow>
      )}
      {filter.pollingPlaceIds && (
        <FilterDisplayRow>
          <Font weight="semiBold">
            {pluralize('Polling Place', filter.pollingPlaceIds.length)}:
          </Font>{' '}
          {filter.pollingPlaceIds
            .map(
              (pollingPlaceId) =>
                CachedElectionLookups.getPollingPlaceById(
                  electionDefinition,
                  pollingPlaceId
                ).name
            )
            .join(', ')}
        </FilterDisplayRow>
      )}
      {filter.partyIds && (
        <FilterDisplayRow>
          <Font weight="semiBold">
            {pluralize('Party', filter.partyIds.length)}:
          </Font>{' '}
          {filter.partyIds
            .map((partyId) =>
              // @coverage-defer
              Tabulation.isNoPartyId(partyId)
                ? 'No Party'
                : CachedElectionLookups.getPartyById(
                    electionDefinition,
                    partyId
                  ).fullName
            )
            .join(', ')}
        </FilterDisplayRow>
      )}
    </FilterContainer>
  );
}
