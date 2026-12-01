import type { DiagnosticRecord, DiagnosticType } from '@votingworks/types';
import type React from 'react';
import { assert } from '@votingworks/basics';
import { H2, P } from '../typography.tsx';
import { InfoIcon, SuccessIcon, WarningIcon } from './icons.tsx';
import type { DiagnosticSectionTitle } from './types.ts';

export interface MarkScanDeviceDiagnosticSectionProps {
  isDeviceConnected?: boolean;
  diagnosticType: DiagnosticType;
  mostRecentDiagnosticRecord?: DiagnosticRecord;
  children?: React.ReactNode;
  title: DiagnosticSectionTitle;
  connectedText?: string;
  notConnectedText?: string;
}

export function MarkScanDeviceDiagnosticSection({
  isDeviceConnected,
  diagnosticType,
  mostRecentDiagnosticRecord,
  children,
  title,
  connectedText,
  notConnectedText,
}: MarkScanDeviceDiagnosticSectionProps): JSX.Element {
  if (mostRecentDiagnosticRecord) {
    assert(mostRecentDiagnosticRecord.type === diagnosticType);
  }

  let detectedText = null;
  if (isDeviceConnected !== undefined) {
    if (isDeviceConnected === true) {
      detectedText = (
        <P>
          <SuccessIcon /> {connectedText || 'Connected'}
        </P>
      );
    } else {
      detectedText = (
        <P>
          <WarningIcon /> {notConnectedText || 'Not connected'}
        </P>
      );
    }
  }

  return (
    <section>
      <H2>{title}</H2>
      {detectedText}
      {!mostRecentDiagnosticRecord ? (
        <P>
          <InfoIcon /> No test on record
        </P>
      ) : mostRecentDiagnosticRecord.outcome === 'fail' ? (
        <P>
          <WarningIcon /> {title} test failed,{' '}
          {new Date(mostRecentDiagnosticRecord.timestamp).toLocaleString()}
          {mostRecentDiagnosticRecord.message
            ? ` — ${mostRecentDiagnosticRecord.message}`
            : ''}
        </P>
      ) : (
        <P>
          <SuccessIcon /> {title} test passed,{' '}
          {new Date(mostRecentDiagnosticRecord.timestamp).toLocaleString()}
        </P>
      )}
      {children}
    </section>
  );
}
