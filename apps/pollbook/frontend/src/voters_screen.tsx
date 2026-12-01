import { MainContent, Font, H1, LinkButton, Icons } from '@votingworks/ui';
import { useState } from 'react';
import type { VoterSearchParams } from '@votingworks/pollbook-backend';
import { useHistory } from 'react-router-dom';
import { assertDefined } from '@votingworks/basics';
import type { Voter } from '@votingworks/types';
import { getDeviceStatuses, getElection } from './api.ts';
import { Column, Row } from './layout.tsx';
import { ElectionManagerNavScreen } from './nav_screen.tsx';
import {
  CheckInDetails,
  VoterSearch,
  createEmptySearchParams,
} from './voter_search_screen.tsx';
import { ExportVoterActivityButton } from './export_voter_activity.tsx';

function getDetailsPageUrl(voter: Voter): string {
  return `/voters/${voter.voterId}`;
}

export function ElectionManagerVotersScreen(): JSX.Element | null {
  const history = useHistory();
  const [search, setSearch] = useState<VoterSearchParams>(
    createEmptySearchParams({ strictMatch: false })
  );
  const getDeviceStatusesQuery = getDeviceStatuses.useQuery();
  const getElectionQuery = getElection.useQuery();

  // @coverage-defer
  if (!getDeviceStatusesQuery.isSuccess || !getElectionQuery.isSuccess) {
    // @coverage-exclude
    return null;
  }

  const election = assertDefined(getElectionQuery.data.unsafeUnwrap());

  return (
    <ElectionManagerNavScreen
      title={
        <Row style={{ justifyContent: 'space-between', width: '100%' }}>
          <H1>Voters</H1>
          <ExportVoterActivityButton />
        </Row>
      }
    >
      <MainContent>
        <VoterSearch
          search={search}
          election={election}
          setSearch={setSearch}
          // @coverage-defer
          onBarcodeScanMatch={(voter) => {
            // @coverage-exclude
            history.push(getDetailsPageUrl(voter));
          }}
          renderAction={(voter) => (
            <Column style={{ gap: '0.5rem' }}>
              {voter.checkIn ? (
                // @coverage-defer
                <CheckInDetails checkIn={voter.checkIn} />
              ) : (
                <span>
                  <Icons.Info /> Not Checked In
                </span>
              )}

              <LinkButton
                style={{ flexWrap: 'nowrap' }}
                to={getDetailsPageUrl(voter)}
              >
                <Font noWrap>View Details</Font>
              </LinkButton>
            </Column>
          )}
        />
      </MainContent>
    </ElectionManagerNavScreen>
  );
}
