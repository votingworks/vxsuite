import pluralize from 'pluralize';
import { CheckboxButton, P } from '@votingworks/ui';
import { useContext, useState } from 'react';
import { assert } from '@votingworks/basics';
import {
  isElectionManagerAuth,
  isFilterEmpty,
  isGroupByEmpty,
} from '@votingworks/utils';
import {
  type Admin,
  getTallyReportMinimumBallotCount,
  type Tabulation,
} from '@votingworks/types';
import { getSystemSettings } from '../../api.ts';
import { AppContext } from '../../contexts/app_context.ts';
import { NavigationScreen } from '../../components/navigation_screen.tsx';
import {
  FilterEditor,
  type FilterType,
} from '../../components/reporting/filter_editor.tsx';
import { GroupByEditor } from '../../components/reporting/group_by_editor.tsx';
import { TallyReportViewer } from '../../components/reporting/tally_report_viewer.tsx';
import {
  canonicalizeFilter,
  canonicalizeGroupBy,
} from '../../utils/reporting.ts';
import {
  ReportBuilderControls,
  ControlLabel,
  reportParentRoutes,
  ReportScreenContainer,
} from '../../components/reporting/shared.tsx';

const TITLE = 'Tally Report Builder';

export function TallyReportBuilder(): JSX.Element {
  const { electionDefinition, auth } = useContext(AppContext);
  assert(electionDefinition);
  assert(isElectionManagerAuth(auth));
  const { election } = electionDefinition;

  const [filter, setFilter] = useState<Admin.FrontendReportingFilter>({});
  const [groupBy, setGroupBy] = useState<Tabulation.GroupBy>({});
  const [redactLowBallotCounts, setRedactLowBallotCounts] = useState(true);
  const systemSettingsQuery = getSystemSettings.useQuery();
  const systemSettings = systemSettingsQuery.data;

  function updateFilter(newFilter: Admin.FrontendReportingFilter) {
    setFilter(canonicalizeFilter(newFilter));
  }

  function updateGroupBy(newGroupBy: Tabulation.GroupBy) {
    setGroupBy(canonicalizeGroupBy(newGroupBy));
  }

  const allowedFilters: FilterType[] = [
    'ballot-style',
    'batch',
    'district',
    'polling-place',
    'precinct',
    'scanner',
    'voting-method',
  ]; // omits party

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
            <P>Organize the results into multiple reports by the following:</P>
            <GroupByEditor
              groupBy={groupBy}
              setGroupBy={updateGroupBy}
              allowedOptions={[
                'groupByBallotStyle',
                'groupByBatch',
                'groupByPollingPlace',
                'groupByPrecinct',
                'groupByScanner',
                'groupByVotingMethod',
              ]} // omits party
            />
          </div>
          {systemSettings?.redactTallyReportsBelowMinimumBallotCount && (
            <div style={{ marginTop: '1.5rem' }}>
              <ControlLabel>Report Options</ControlLabel>
              <CheckboxButton
                label={`Redact results with fewer than ${pluralize(
                  'ballot',
                  getTallyReportMinimumBallotCount(systemSettings),
                  true
                )}`}
                isChecked={redactLowBallotCounts}
                onChange={setRedactLowBallotCounts}
              />
            </div>
          )}
        </ReportBuilderControls>
        <TallyReportViewer
          filter={filter}
          groupBy={groupBy}
          disabled={!hasMadeSelections}
          autoGenerateReport={false}
          skipRedaction={!redactLowBallotCounts}
        />
      </ReportScreenContainer>
    </NavigationScreen>
  );
}
