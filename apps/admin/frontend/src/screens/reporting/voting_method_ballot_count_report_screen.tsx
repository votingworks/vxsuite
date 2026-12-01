import { useContext } from 'react';
import { assert } from '@votingworks/basics';
import { isElectionManagerAuth } from '@votingworks/utils';
import { AppContext } from '../../contexts/app_context.ts';
import { NavigationScreen } from '../../components/navigation_screen.tsx';
import { BallotCountReportViewer } from '../../components/reporting/ballot_count_report_viewer.tsx';
import {
  reportParentRoutes,
  ReportScreenContainer,
} from '../../components/reporting/shared.tsx';

export const TITLE = 'Voting Method Ballot Count Report';

export function VotingMethodBallotCountReport(): JSX.Element {
  const { electionDefinition, auth } = useContext(AppContext);
  assert(electionDefinition);
  assert(isElectionManagerAuth(auth));

  return (
    <NavigationScreen title={TITLE} parentRoutes={reportParentRoutes} noPadding>
      <ReportScreenContainer>
        <BallotCountReportViewer
          filter={{}}
          groupBy={{
            groupByVotingMethod: true,
            groupByParty: electionDefinition.election.type === 'primary',
          }}
          includeSheetCounts={false}
          disabled={false}
          autoGenerateReport
        />
      </ReportScreenContainer>
    </NavigationScreen>
  );
}
