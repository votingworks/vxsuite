import { P } from '@votingworks/ui';
import { useContext, useState } from 'react';
import { assert } from '@votingworks/basics';
import { isElectionManagerAuth, isGroupByEmpty } from '@votingworks/utils';
import type { Admin, Tabulation } from '@votingworks/types';
import { AppContext } from '../../contexts/app_context.ts';
import { NavigationScreen } from '../../components/navigation_screen.tsx';
import {
  FilterEditor,
  type FilterType,
} from '../../components/reporting/filter_editor.tsx';
import {
  GroupByEditor,
  type GroupByEditorOption,
} from '../../components/reporting/group_by_editor.tsx';
import {
  canonicalizeFilter,
  canonicalizeGroupBy,
  isFilterEmpty,
} from '../../utils/reporting.ts';
import { BallotCountReportViewer } from '../../components/reporting/ballot_count_report_viewer.tsx';
import { getMaxSheetsPerBallot, getSystemSettings } from '../../api.ts';
import {
  ControlLabel,
  ReportBuilderControls,
  reportParentRoutes,
  ReportScreenContainer,
} from '../../components/reporting/shared.tsx';

export const TITLE = 'Ballot Count Report Builder';

export function BallotCountReportBuilder(): React.ReactNode {
  const { electionDefinition, auth } = useContext(AppContext);
  assert(electionDefinition);
  assert(isElectionManagerAuth(auth));
  const { election } = electionDefinition;

  const systemSettingsQuery = getSystemSettings.useQuery();
  const maxSheetsPerBallotQuery = getMaxSheetsPerBallot.useQuery();

  const [filter, setFilter] = useState<Admin.FrontendReportingFilter>({});
  const [groupBy, setGroupBy] = useState<Tabulation.GroupBy>({});
  const [includeSheetCounts, setIncludeSheetCounts] = useState<boolean>(false);

  if (!maxSheetsPerBallotQuery.isSuccess) {
    return null;
  }

  function updateFilter(newFilter: Admin.FrontendReportingFilter) {
    setFilter(canonicalizeFilter(newFilter));
  }

  function updateGroupBy(newGroupBy: Tabulation.GroupBy) {
    setGroupBy(canonicalizeGroupBy(newGroupBy));
  }

  const allowedFilters: FilterType[] = [
    'adjudication-status',
    'ballot-style',
    'batch',
    'district',
    'polling-place',
    'precinct',
    'scanner',
    'voting-method',
  ];
  const allowedGroupBys: GroupByEditorOption[] = [
    'groupByBallotStyle',
    'groupByBatch',
    'groupByBatchDate',
    'groupByPollingPlace',
    'groupByPrecinct',
    'groupByScanner',
    'groupByVotingMethod',
  ];
  if (systemSettingsQuery.data?.countCentralScanBallotsOnlyAfterAdjudication) {
    allowedFilters.push('reporting-status');
    allowedGroupBys.push('groupByReportingStatus');
  }
  if (electionDefinition.election.type === 'primary') {
    allowedFilters.push('party');
    allowedGroupBys.push('groupByParty');
  }
  const maxSheetsPerBallot = maxSheetsPerBallotQuery.data;
  if (maxSheetsPerBallot && maxSheetsPerBallot > 1) {
    allowedGroupBys.push('includeSheetCounts');
  }

  const hasMadeSelections = !isFilterEmpty(filter) || !isGroupByEmpty(groupBy);
  return (
    <NavigationScreen title={TITLE} parentRoutes={reportParentRoutes} noPadding>
      <ReportScreenContainer>
        <ReportBuilderControls>
          <div style={{ marginBottom: '1.5rem' }}>
            <ControlLabel>Filters</ControlLabel>
            <P>Restrict the report to ballots matching following criteria:</P>
            <FilterEditor
              election={election}
              onChange={updateFilter}
              allowedFilters={allowedFilters}
            />
          </div>
          <div>
            <ControlLabel>Report By</ControlLabel>
            <P>Organize the ballot counts into rows by the following:</P>
            <GroupByEditor
              groupBy={groupBy}
              setGroupBy={updateGroupBy}
              includeSheetCounts={includeSheetCounts}
              setIncludeSheetCounts={setIncludeSheetCounts}
              allowedOptions={allowedGroupBys}
            />
          </div>
        </ReportBuilderControls>
        <BallotCountReportViewer
          filter={filter}
          groupBy={groupBy}
          includeSheetCounts={includeSheetCounts}
          disabled={!hasMadeSelections}
          autoGenerateReport={false}
        />
      </ReportScreenContainer>
    </NavigationScreen>
  );
}
