import { useContext } from 'react';
import { useHistory } from 'react-router-dom';
import { assert } from '@votingworks/basics';
import { LinkButton } from '@votingworks/ui';
import { RegisteredVoterCountsGrid } from '@votingworks/election-definition-ui';
import { listRegisteredVoterCounts } from '@votingworks/types';
import { getRegisteredVoterCountParties } from '@votingworks/utils';

import { AppContext } from '../../contexts/app_context.ts';
import { NavigationScreen } from '../../components/navigation_screen.tsx';
import {
  ExportActions,
  reportParentRoutes,
  ReportScreenContainer,
} from '../../components/reporting/shared.tsx';
import { routerPaths } from '../../router_paths.ts';
import {
  getRegisteredVoterCounts,
  updateRegisteredVoterCountsAfterConfiguration,
} from '../../api.ts';
import { TITLE } from './voter_turnout_report_screen.tsx';

export function EditRegisteredVoterCountsScreen(): JSX.Element | null {
  const { electionDefinition, isOfficialResults } = useContext(AppContext);
  assert(electionDefinition);
  const { election } = electionDefinition;
  const history = useHistory();
  const registeredVoterCountsQuery = getRegisteredVoterCounts.useQuery();
  const updateRegisteredVoterCountsAfterConfigurationMutation =
    updateRegisteredVoterCountsAfterConfiguration.useMutation();

  if (!registeredVoterCountsQuery.isSuccess) {
    return null;
  }

  const savedCounts = registeredVoterCountsQuery.data ?? {};
  const counts = listRegisteredVoterCounts(election.precincts, savedCounts);
  const saving =
    updateRegisteredVoterCountsAfterConfigurationMutation.isLoading;

  return (
    <NavigationScreen title={TITLE} parentRoutes={reportParentRoutes} noPadding>
      <ReportScreenContainer>
        <div style={{ padding: '1rem' }}>
          <ExportActions>
            <LinkButton to={routerPaths.voterTurnoutReport} disabled={saving}>
              Back
            </LinkButton>
          </ExportActions>
        </div>
        <RegisteredVoterCountsGrid
          isLocked={isOfficialResults}
          editing
          onEditingChange={() => history.push(routerPaths.voterTurnoutReport)}
          breakOutByParty={counts.some(({ count }) => count?.byParty)}
          parties={getRegisteredVoterCountParties(election)}
          withNonpartisan={counts.some(
            ({ count }) => count?.nonpartisan !== undefined
          )}
          precincts={election.precincts}
          savedCounts={savedCounts}
          requireAllCounts
          onSave={(precincts) =>
            updateRegisteredVoterCountsAfterConfigurationMutation.mutateAsync({
              precincts,
            })
          }
        />
      </ReportScreenContainer>
    </NavigationScreen>
  );
}
