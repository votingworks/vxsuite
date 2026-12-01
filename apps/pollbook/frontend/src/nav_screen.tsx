import React, { useState } from 'react';
import {
  AppLogo,
  BatteryStatus,
  Button,
  DateTimeDisplay,
  H1,
  Icons,
  LeftNav,
  LockMachineButton,
  Main,
  MainHeader,
  Modal,
  ModalWidth,
  NavLink,
  NavList,
  NavListItem,
  Screen,
  SessionTimeLimitTimer,
  Table,
  Toolbar as ToolbarContainer,
} from '@votingworks/ui';
import { Link, useRouteMatch } from 'react-router-dom';
import styled from 'styled-components';
import { formatElectionHashes, type PrinterStatus } from '@votingworks/types';
import type {
  BarcodeScannerStatus,
  NetworkStatus,
  PollbookConfigurationInformation,
  PollbookServiceInfo,
} from '@votingworks/pollbook-backend';
import type { UsbDriveStatus } from '@votingworks/usb-drive';
import { format } from '@votingworks/utils';
import { throwIllegalValue } from '@votingworks/basics';
import { Row } from './layout.tsx';
import {
  getDeviceStatuses,
  resetNetwork,
  logOut,
  getElection,
  getPollbookConfigurationInformation,
  getAuthStatus,
} from './api.ts';
import { PollbookConnectionStatus } from './types.ts';
import { VerticalElectionInfoBar } from './election_info_bar.tsx';

// To avoid constant jumpiness in the last seen time in the UI round the time difference down to the last 5 seconds.

export const Header = styled(MainHeader)`
  display: flex;
  align-items: center;
  justify-content: space-between;
  padding-left: 0.75rem;
  gap: 0.5rem;
`;

function isCurrentMachineConfigured(
  currentMachineConfiguration: PollbookConfigurationInformation
): boolean {
  return (
    !!currentMachineConfiguration.electionBallotHash &&
    !!currentMachineConfiguration.configuredPrecinctId
  );
}

function getIconAndLabelForPollbookConnection(
  pollbook: PollbookServiceInfo,
  currentMachineConfiguration: PollbookConfigurationInformation
): [React.ReactNode, string] {
  const typedStatus = pollbook.status;
  switch (typedStatus) {
    case PollbookConnectionStatus.Connected: {
      if (isCurrentMachineConfigured(currentMachineConfiguration)) {
        return [
          <Icons.Done key={pollbook.machineId} color="success" />,
          'Synced',
        ];
      }
      // @coverage-defer
      // The backend will update this pollbook to MismatchedConfiguration so just show that in the frontend premptively.
      return [
        <Icons.Info key={pollbook.machineId} color="neutral" />,
        'Connected',
      ];
    }
    case PollbookConnectionStatus.LostConnection: {
      return [
        <Icons.Warning key={pollbook.machineId} color="warning" />,
        'Lost Connection',
      ];
    }
    case PollbookConnectionStatus.ShutDown: {
      return [
        <Icons.Info key={pollbook.machineId} color="neutral" />,
        'Powered Off',
      ];
    }
    case PollbookConnectionStatus.IncompatibleSoftwareVersion: {
      return [
        <Icons.Danger key={pollbook.machineId} color="danger" />,
        'Incompatible Machine',
      ];
    }
    case PollbookConnectionStatus.MismatchedConfiguration: {
      if (!isCurrentMachineConfigured(currentMachineConfiguration)) {
        return [
          <Icons.Info key={pollbook.machineId} color="neutral" />,
          'Connected',
        ];
      }
      if (
        currentMachineConfiguration.electionBallotHash !==
          pollbook.electionBallotHash ||
        currentMachineConfiguration.pollbookPackageHash !==
          pollbook.pollbookPackageHash
      ) {
        return [
          <Icons.Info key={pollbook.machineId} color="neutral" />,
          'Different Election',
        ];
      }
      return [
        <Icons.Info key={pollbook.machineId} color="neutral" />,
        'Different Precinct',
      ];
    }
    default: {
      throwIllegalValue(typedStatus);
    }
  }
}

function NetworkStatus({
  status,
  currentMachineConfiguration,
}: {
  status: NetworkStatus;
  currentMachineConfiguration: PollbookConfigurationInformation;
}) {
  const [showModal, setShowModal] = useState(false);
  const [isResetting, setIsResetting] = useState(false);
  const connectionStatusOrder = [
    PollbookConnectionStatus.Connected,
    PollbookConnectionStatus.MismatchedConfiguration,
    PollbookConnectionStatus.LostConnection,
    PollbookConnectionStatus.ShutDown,
    PollbookConnectionStatus.IncompatibleSoftwareVersion,
  ];

  const sortedPollbooks = [...status.pollbooks].sort((a, b) => {
    const statusA = connectionStatusOrder.indexOf(a.status);
    const statusB = connectionStatusOrder.indexOf(b.status);
    if (statusA !== statusB) {
      return statusA - statusB;
    }
    return a.machineId.localeCompare(b.machineId);
  });

  const resetNetworkMutation = resetNetwork.useMutation();

  // @coverage-defer
  function resetNetworkConnection() {
    setIsResetting(true);
    resetNetworkMutation.mutate(undefined, {
      onSuccess: () => {
        setIsResetting(false);
      },
    });
  }

  return (
    <Row
      onClick={() => setShowModal(!showModal)}
      style={{ gap: '0.25rem', alignItems: 'center', position: 'relative' }}
      data-testid="network-status"
    >
      <Icons.Antenna color="inverse" style={{ cursor: 'pointer' }} />
      {status.isOnline ? (
        // Add one for the current machine
        1 +
        status.pollbooks.filter(
          (pollbook) =>
            pollbook.status === PollbookConnectionStatus.Connected ||
            pollbook.status === PollbookConnectionStatus.MismatchedConfiguration
        ).length
      ) : isResetting ? (
        // @coverage-defer
        <Icons.Loading />
      ) : (
        <Icons.Warning color="inverseWarning" />
      )}
      {showModal && (
        <Modal
          modalWidth={ModalWidth.Wide}
          title="Network Details"
          content={
            <div>
              {!status.isOnline && !isResetting && (
                <div>Network is offline.</div>
              )}
              {isResetting && (
                // @coverage-defer
                <div>
                  <Icons.Loading /> Resetting network connection...
                </div>
              )}
              {sortedPollbooks.length === 0 && status.isOnline && (
                <span>No poll books found.</span>
              )}
              {status.isOnline &&
                !isResetting &&
                sortedPollbooks.length > 0 && (
                  <Table>
                    <thead>
                      <tr>
                        <th />
                        <th>Status</th>
                        <th>Machine ID</th>
                        <th>Election</th>
                        <th>Last Seen</th>
                        <th># Check-Ins</th>
                      </tr>
                    </thead>
                    <tbody>
                      {sortedPollbooks.map((pollbook) => {
                        const [icon, label] =
                          getIconAndLabelForPollbookConnection(
                            pollbook,
                            currentMachineConfiguration
                          );
                        return (
                          <tr
                            data-testid="pollbook-row"
                            key={pollbook.machineId}
                            style={{ gap: '0.5rem', alignItems: 'center' }}
                          >
                            <td>{icon}</td>
                            <td>{label}</td>
                            <td>{pollbook.machineId}</td>
                            <td>
                              {pollbook.electionBallotHash &&
                              pollbook.pollbookPackageHash
                                ? formatElectionHashes(
                                    pollbook.electionBallotHash,
                                    pollbook.pollbookPackageHash
                                  )
                                : ' - '}
                            </td>
                            <td style={{ width: '10rem' }}>
                              {format.relativeTime(pollbook.lastSeen)}
                            </td>
                            <td>{pollbook.numCheckIns} check-ins</td>
                          </tr>
                        );
                      })}
                    </tbody>
                  </Table>
                )}
            </div>
          }
          actions={
            <React.Fragment>
              <Button onPress={resetNetworkConnection} color="primary">
                Reset Network
              </Button>
              <Button onPress={() => setShowModal(false)}>Close</Button>
            </React.Fragment>
          }
        />
      )}
    </Row>
  );
}

function UsbStatus({ status }: { status: UsbDriveStatus }) {
  return (
    <Row style={{ gap: '0.25rem', alignItems: 'center' }}>
      <Icons.UsbDrive color="inverse" />
      {status.status !== 'mounted' && <Icons.Warning color="inverseWarning" />}
    </Row>
  );
}

function BarcodeScannerStatus({ status }: { status: BarcodeScannerStatus }) {
  return (
    <Row
      data-testid="barcode-scanner-status"
      style={{ gap: '0.25rem', alignItems: 'center' }}
    >
      <Icons.IdCard color="inverse" />
      {!status.connected && <Icons.Warning color="inverseWarning" />}
    </Row>
  );
}

function PrinterStatus({ status }: { status: PrinterStatus }) {
  return (
    <Row style={{ gap: '0.25rem', alignItems: 'center' }}>
      <Icons.Print color="inverse" />
      {!status.connected && <Icons.Warning color="inverseWarning" />}
    </Row>
  );
}

// @coverage-defer
export function DeviceStatusBar({
  showLogOutButton = true,
} = {}): JSX.Element | null {
  const getDeviceStatusesQuery = getDeviceStatuses.useQuery();
  const getPollbookConfigurationInformationQuery =
    getPollbookConfigurationInformation.useQuery();
  const logOutMutation = logOut.useMutation();
  if (
    !getDeviceStatusesQuery.isSuccess ||
    !getPollbookConfigurationInformationQuery.isSuccess
  ) {
    return null;
  }
  const { network, battery, usbDrive, printer, barcodeScanner } =
    getDeviceStatusesQuery.data;
  const pollbookConfiguration = getPollbookConfigurationInformationQuery.data;

  return (
    <ToolbarContainer>
      <NetworkStatus
        status={network}
        currentMachineConfiguration={pollbookConfiguration}
      />
      <PrinterStatus status={printer} />
      <BarcodeScannerStatus status={barcodeScanner} />
      <UsbStatus status={usbDrive} />
      {battery && <BatteryStatus batteryInfo={battery} />}
      <DateTimeDisplay />
      {showLogOutButton && (
        <LockMachineButton onLock={() => logOutMutation.mutate()} />
      )}
    </ToolbarContainer>
  );
}

export function NavScreen({
  navContent,
  children,
}: {
  navContent?: React.ReactNode;
  children?: React.ReactNode;
}): JSX.Element | null {
  const getElectionQuery = getElection.useQuery();
  const getMachineInfoQuery = getPollbookConfigurationInformation.useQuery();
  const getAuthStatusQuery = getAuthStatus.useQuery();

  if (
    !(
      getElectionQuery.isSuccess &&
      getMachineInfoQuery.isSuccess &&
      getAuthStatusQuery.isSuccess
    )
  ) {
    return null;
  }

  const election = getElectionQuery.data.ok();
  const {
    configuredPrecinctId,
    machineId,
    codeVersion,
    electionBallotHash,
    pollbookPackageHash,
  } = getMachineInfoQuery.data;
  const auth = getAuthStatusQuery.data;

  return (
    <Screen flexDirection="row">
      <LeftNav style={{ width: '13rem' }}>
        <Link to="/">
          <AppLogo appName="VxPollBook" />
        </Link>
        {navContent}
        <div style={{ marginTop: 'auto' }}>
          <VerticalElectionInfoBar
            election={election}
            electionBallotHash={electionBallotHash}
            pollbookPackageHash={pollbookPackageHash}
            machineId={machineId}
            codeVersion={codeVersion}
            configuredPrecinctId={configuredPrecinctId}
            inverse
          />
        </div>
      </LeftNav>
      <Main flexColumn>
        <DeviceStatusBar />
        <SessionTimeLimitTimer authStatus={auth} />
        {children}
      </Main>
    </Screen>
  );
}

export const systemAdministratorRoutes = {
  election: { title: 'Election', path: '/election' },
  smartCards: { title: 'Smart Cards', path: '/smart-cards' },
  settings: { title: 'Settings', path: '/settings' },
} satisfies Record<string, { title: string; path: string }>;

export function SystemAdministratorNavScreen({
  title,
  children,
}: {
  title: string | React.ReactNode;
  children: React.ReactNode;
}): JSX.Element {
  const currentRoute = useRouteMatch();

  return (
    <NavScreen
      navContent={
        <NavList>
          {Object.values(systemAdministratorRoutes).map((route) => (
            <NavListItem key={route.path}>
              <NavLink
                to={route.path}
                isActive={route.path === currentRoute.url}
              >
                {route.title}
              </NavLink>
            </NavListItem>
          ))}
        </NavList>
      }
    >
      {/* @coverage-defer */}
      <Header>{typeof title === 'string' ? <H1>{title}</H1> : title}</Header>
      {children}
    </NavScreen>
  );
}

export const electionManagerRoutes = {
  election: { title: 'Election', path: '/election' },
  voters: { title: 'Voters', path: '/voters' },
  addVoter: { title: 'Registration', path: '/registration' },
  statistics: { title: 'Statistics', path: '/statistics' },
  settings: { title: 'Settings', path: '/settings' },
} satisfies Record<string, { title: string; path: string }>;

export function ElectionManagerNavScreen({
  title,
  children,
}: {
  title?: string | React.ReactNode;
  children: React.ReactNode;
}): JSX.Element {
  const currentRoute = useRouteMatch();

  return (
    <NavScreen
      navContent={
        <NavList>
          {Object.values(electionManagerRoutes).map((route) => (
            <NavListItem key={route.path}>
              <NavLink
                to={route.path}
                isActive={route.path === currentRoute.url}
              >
                {route.title}
              </NavLink>
            </NavListItem>
          ))}
        </NavList>
      }
    >
      {title && (
        <Header>{typeof title === 'string' ? <H1>{title}</H1> : title}</Header>
      )}
      {children}
    </NavScreen>
  );
}

export const pollWorkerRoutes = {
  checkIn: { title: 'Check-In', path: '/check-in' },
} satisfies Record<string, { title: string; path: string }>;

export function NoNavScreen({
  children,
}: {
  children: React.ReactNode;
}): JSX.Element {
  return (
    <Screen flexDirection="row">
      <Main flexColumn>{children}</Main>
    </Screen>
  );
}
