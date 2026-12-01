import {
  type Election,
  type ElectionDefinition,
  formatElectionHashes,
  type PartyId,
  pollingPlaceFromElection,
  type PollsTransitionType,
  Tabulation,
} from '@votingworks/types';
import {
  formatFullDateTimeZone,
  CachedElectionLookups,
  getPollsReportTitle,
  getPollsTransitionActionPastTense,
} from '@votingworks/utils';
import { DateTime } from 'luxon';
import React from 'react';
import { assertDefined } from '@votingworks/basics';
import { LogoMark } from '../logo_mark.tsx';
import { CertificationSignatures } from './certification_signatures.tsx';
import {
  LabeledValue,
  ReportElectionInfo,
  ReportHeader,
  ReportMetadata,
  ReportSubtitle,
  ReportTitle,
  TestModeReportBanner,
} from './report_header.tsx';

interface Props {
  electionDefinition: ElectionDefinition;
  electionPackageHash: string;
  partyId?: PartyId;
  pollingPlaceId?: string;
  pollsTransition: PollsTransitionType;
  isLiveMode: boolean;
  pollsTransitionedTime: number;
  reportPrintedTime: number;
  precinctScannerMachineId: string;
  batchId?: string;
}

export function PrecinctScannerReportHeader({
  electionDefinition,
  electionPackageHash,
  partyId,
  pollingPlaceId,
  pollsTransition,
  isLiveMode,
  pollsTransitionedTime,
  reportPrintedTime,
  precinctScannerMachineId,
  batchId,
}: Props): JSX.Element {
  const { election } = electionDefinition;
  const showTallies =
    pollsTransition === 'open_polls' || pollsTransition === 'close_polls';
  const locationName = precinctScannerLocationName({
    election,
    pollingPlaceId,
  });
  const reportTitle = `${getPollsReportTitle(
    pollsTransition
  )} • ${locationName}`;
  const partyLabel =
    showTallies && election.type === 'primary'
      ? partyId
        ? CachedElectionLookups.getPartyById(electionDefinition, partyId)
            .fullName
        : 'Nonpartisan Contests'
      : undefined;

  return (
    <React.Fragment>
      {!isLiveMode && <TestModeReportBanner />}
      <LogoMark />
      <ReportHeader>
        <ReportTitle>{reportTitle}</ReportTitle>
        {partyLabel && <ReportSubtitle>{partyLabel}</ReportSubtitle>}
        <ReportElectionInfo election={election} />
        <ReportMetadata wrapItems={!!batchId}>
          <LabeledValue
            label={getPollsTransitionActionPastTense(pollsTransition)}
            value={formatFullDateTimeZone(
              DateTime.fromMillis(pollsTransitionedTime),
              { includeWeekday: false, includeSeconds: true }
            )}
          />
          <LabeledValue
            label="Report Printed"
            value={formatFullDateTimeZone(
              DateTime.fromMillis(reportPrintedTime),
              { includeWeekday: false, includeSeconds: true }
            )}
          />
          <LabeledValue label="Scanner ID" value={precinctScannerMachineId} />
          <LabeledValue
            label="Election ID"
            value={formatElectionHashes(
              electionDefinition.ballotHash,
              electionPackageHash
            )}
          />
          {batchId && (
            <LabeledValue
              label="Batch ID"
              value={Tabulation.formatBatchId(batchId)}
            />
          )}
        </ReportMetadata>
        <CertificationSignatures />
      </ReportHeader>
    </React.Fragment>
  );
}

export function precinctScannerLocationName(p: {
  election: Election;
  pollingPlaceId?: string;
}): string {
  const pollingPlaceId = assertDefined(p.pollingPlaceId);
  const pollingPlace = pollingPlaceFromElection(p.election, pollingPlaceId);

  return pollingPlace.name;
}
