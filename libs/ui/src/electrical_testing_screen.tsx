import type { UsbDriveStatus } from '@votingworks/usb-drive';
import type { DateTime } from 'luxon';
import React from 'react';
import { styled } from './styled.ts';
import { Button } from './button.tsx';
import { Card } from './card.tsx';
import { Icons } from './icons.tsx';
import { Main } from './main.tsx';
import { Screen } from './screen.tsx';
import { Caption, H6 } from './typography.tsx';
import { ExportLogsModal } from './export_logs_modal.tsx';
import {
  type SignedHashValidationApiClient,
  SignedHashValidationButton,
} from './signed_hash_validation_button.tsx';

const Row = styled.div<{ gap?: string }>`
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: ${({ gap = 0 }) => gap};
`;

const Column = styled.div<{ gap?: string }>`
  display: flex;
  flex-direction: column;
  flex: 1;
  gap: ${({ gap = 0 }) => gap};
`;

const PlayPauseButtonBase = styled.button`
  flex-shrink: 0;
  background-color: #ddd;
  width: 1.5rem;
  height: 1.5rem;
  border-radius: 50%;
  border: none;
  cursor: pointer;
  font-size: 1rem;
  padding: 0;
`;

function PlayPauseButton({
  isRunning,
  onPress,
}: {
  isRunning: boolean;
  onPress: () => void;
}) {
  return (
    <PlayPauseButtonBase onClick={onPress}>
      {isRunning ? <Icons.Pause /> : <Icons.Play />}
    </PlayPauseButtonBase>
  );
}

function formatTimestamp(timestamp: DateTime): string {
  return timestamp.toLocal().toFormat('h:mm:ss a MM/dd/yyyy');
}

const StatusBody = styled.div`
  display: grid;
  gap: 0.5rem;
  grid-template-rows: 1fr min-content;
`;

function StatusCard({
  title,
  statusMessage,
  body,
  updatedAt,
  isRunning,
  onToggleRunning,
}: {
  title: React.ReactNode;
  statusMessage?: React.ReactNode;
  body?: React.ReactNode;
  updatedAt?: DateTime;
  isRunning?: boolean;
  onToggleRunning?: () => void;
}) {
  return (
    <Card>
      <Row style={{ alignItems: 'baseline' }}>
        <Column>
          <H6 style={{ flexGrow: 0 }}>{title}</H6>
          {statusMessage && <div>{statusMessage}</div>}
        </Column>
        {typeof isRunning === 'boolean' && onToggleRunning && (
          <Column style={{ flexGrow: 0, alignContent: 'center' }}>
            <PlayPauseButton isRunning={isRunning} onPress={onToggleRunning} />
          </Column>
        )}
      </Row>
      <StatusBody>
        <div>{body}</div>
        {updatedAt && (
          <Caption style={{ flexGrow: 0 }}>
            {formatTimestamp(updatedAt)}
          </Caption>
        )}
      </StatusBody>
    </Card>
  );
}

const Cards = styled.div`
  display: grid;
  gap: 1rem;
  grid-template-columns: 1fr 1fr;
  padding: 0.5rem;
`;

const Footer = styled.div`
  display: grid;
  gap: 0.5rem;
  grid-template-columns: repeat(2, 1fr);

  > :last-child:nth-child(2n-1) {
    grid-column: 1 / -1;
  }
`;

export interface Task<Id = string> {
  id: Id;
  title: React.ReactNode;
  icon: React.ReactNode;
  body?: React.ReactNode;
  statusMessage?: React.ReactNode;
  updatedAt?: DateTime;
  isRunning?: boolean;
  toggleIsRunning?: () => void;
}

export function ElectricalTestingScreen<Id extends React.Key>({
  header,
  tasks,
  modals,
  powerDown,
  usbDriveStatus,
  apiClient,
}: {
  header?: React.ReactNode;
  tasks: ReadonlyArray<Task<Id>>;
  modals?: React.ReactNode;
  powerDown?: () => void;
  usbDriveStatus?: UsbDriveStatus;
  /** API client for signed hash validation */
  apiClient: SignedHashValidationApiClient;
}): JSX.Element {
  const [isSaveLogsModalOpen, setIsSaveLogsModalOpen] = React.useState(false);

  return (
    <Screen>
      {header}
      <Main padded flexColumn>
        <Column>
          <Cards>
            {tasks.map((t) => (
              <StatusCard
                key={t.id}
                title={
                  <React.Fragment>
                    {t.icon} {t.title}
                  </React.Fragment>
                }
                body={t.body}
                statusMessage={t.statusMessage}
                updatedAt={t.updatedAt}
                isRunning={t.isRunning}
                onToggleRunning={t.toggleIsRunning}
              />
            ))}
          </Cards>
          <div style={{ flexGrow: 1 }} /> {/* spacer */}
          <Footer>
            <SignedHashValidationButton apiClient={apiClient} />
            <Button
              icon={<Icons.Save />}
              onPress={() => setIsSaveLogsModalOpen(true)}
            >
              Save Logs
            </Button>
            {powerDown && (
              <Button icon={<Icons.PowerOff />} onPress={powerDown}>
                Power Down
              </Button>
            )}
          </Footer>
        </Column>
        {isSaveLogsModalOpen && usbDriveStatus && (
          <ExportLogsModal
            onClose={() => setIsSaveLogsModalOpen(false)}
            usbDriveStatus={usbDriveStatus}
          />
        )}
        {modals}
      </Main>
    </Screen>
  );
}
