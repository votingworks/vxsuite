import { useContext } from 'react';
import { assert } from '@votingworks/basics';
import { isElectionManagerAuth } from '@votingworks/utils';
import { AppContext } from '../../contexts/app_context.ts';
import { NavigationScreen } from '../../components/navigation_screen.tsx';
import { TallyReportViewer } from '../../components/reporting/tally_report_viewer.tsx';
import {
  reportParentRoutes,
  ReportScreenContainer,
} from '../../components/reporting/shared.tsx';

export const TITLE = 'All Precincts Tally Report';

export function AllPrecinctsTallyReportScreen(): JSX.Element {
  const { electionDefinition, auth } = useContext(AppContext);
  assert(electionDefinition);
  assert(isElectionManagerAuth(auth));

  return (
    <NavigationScreen title={TITLE} parentRoutes={reportParentRoutes} noPadding>
      <ReportScreenContainer>
        <TallyReportViewer
          filter={{}}
          groupBy={{ groupByPrecinct: true }}
          disabled={false}
          autoGenerateReport
        />
      </ReportScreenContainer>
    </NavigationScreen>
  );
}
