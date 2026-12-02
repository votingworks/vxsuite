import { useContext } from 'react';
import { Callout, Icons, Loading, ScrollTable, styled } from '@votingworks/ui';

import { format } from '@votingworks/utils';
import { Admin } from '@votingworks/types';
import { assertDefined, throwIllegalValue } from '@votingworks/basics';
import type { MachineRecord } from '@votingworks/admin-backend';
import { getNetworkStatus, getScannerImportCounts } from '../../api.ts';
import { AppContext } from '../../contexts/app_context.ts';
import { GAP } from './styles.ts';

const Container = styled.div`
  display: flex;
  flex-direction: column;
  height: 100%;
  padding: ${GAP};
`;

const InlineStatus = styled.div`
  display: flex;
  align-items: center;
  gap: 0.5rem;
  white-space: nowrap;
`;

function ScannerStatus({ scanner }: { scanner: MachineRecord }): JSX.Element {
  if (scanner.status === Admin.ClientMachineStatus.Offline) {
    return (
      <InlineStatus>
        <Icons.Danger color="danger" /> Offline
      </InlineStatus>
    );
  }
  const { registrationError } = scanner;
  if (registrationError) {
    switch (registrationError) {
      case 'code-version-mismatch':
        return (
          <InlineStatus>
            <Icons.Danger color="danger" /> Incompatible Software
          </InlineStatus>
        );
      case 'ballot-hash-mismatch':
        return (
          <InlineStatus>
            <Icons.Warning color="warning" /> Different Election
          </InlineStatus>
        );
      case 'scanner-unconfigured':
        return (
          <InlineStatus>
            <Icons.Warning color="warning" /> Scanner Not Configured
          </InlineStatus>
        );
      case 'host-unconfigured':
        return (
          <InlineStatus>
            <Icons.Warning color="warning" /> VxAdmin Not Configured
          </InlineStatus>
        );
      // Results being official refuses the scanner's batches, not the
      // scanner itself, so it still reads as connected here.
      case 'results-official':
        break;
      case 'invalid-mode':
        return (
          <InlineStatus>
            <Icons.Warning color="warning" /> Ballot Mode Mismatch
          </InlineStatus>
        );
      default:
        throwIllegalValue(registrationError);
    }
  }
  return (
    <InlineStatus>
      <Icons.Done color="success" /> Connected
    </InlineStatus>
  );
}

export function ScannersTab(): JSX.Element {
  const { electionDefinition } = useContext(AppContext);
  const { election } = assertDefined(electionDefinition);
  const networkStatusQuery = getNetworkStatus.usePollingQuery();
  const importCountsQuery = getScannerImportCounts.usePollingQuery();

  if (!networkStatusQuery.isSuccess || !importCountsQuery.isSuccess) {
    return <Loading isFullscreen />;
  }

  const { connectedScanners } = networkStatusQuery.data;
  const importCounts = importCountsQuery.data;

  function pollingPlaceName(pollingPlaceId: string | null): string {
    if (!pollingPlaceId) return '—';
    const pollingPlace = election.pollingPlaces.find(
      (p) => p.id === pollingPlaceId
    );
    return pollingPlace?.name ?? pollingPlaceId;
  }

  if (connectedScanners.length === 0) {
    return (
      <Container>
        <Callout color="neutral" icon="Loading">
          Waiting for central scanners to connect…
        </Callout>
      </Container>
    );
  }

  return (
    <Container>
      <ScrollTable>
        <ScrollTable.Header>
          <ScrollTable.Column>Scanner</ScrollTable.Column>
          <ScrollTable.Column>Polling Place</ScrollTable.Column>
          <ScrollTable.Column>Status</ScrollTable.Column>
          <ScrollTable.Column>CVRs</ScrollTable.Column>
          <ScrollTable.Column>Batches</ScrollTable.Column>
          <ScrollTable.Column>Last Seen</ScrollTable.Column>
        </ScrollTable.Header>
        <ScrollTable.Body>
          {connectedScanners.map((scanner) => (
            <ScrollTable.Row key={scanner.machineId}>
              <ScrollTable.Cell>{scanner.machineId}</ScrollTable.Cell>
              <ScrollTable.Cell>
                {pollingPlaceName(scanner.pollingPlaceId)}
              </ScrollTable.Cell>
              <ScrollTable.Cell>
                <ScannerStatus scanner={scanner} />
              </ScrollTable.Cell>
              <ScrollTable.Cell>
                {format.count(importCounts[scanner.machineId]?.cvrCount ?? 0)}
              </ScrollTable.Cell>
              <ScrollTable.Cell>
                {format.count(importCounts[scanner.machineId]?.batchCount ?? 0)}
              </ScrollTable.Cell>
              <ScrollTable.Cell>
                {format.relativeTime(scanner.lastSeenAt)}
              </ScrollTable.Cell>
            </ScrollTable.Row>
          ))}
        </ScrollTable.Body>
      </ScrollTable>
    </Container>
  );
}
