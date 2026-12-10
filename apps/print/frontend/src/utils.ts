import {
  findPrecinctOrSplit,
  getPrimaryElectionType,
  type Election,
  type PartyId,
  type PrinterStatus,
} from '@votingworks/types';
import {
  getBlockingPrinterStateReason,
  getNonPartisanBallotLabel,
} from '@votingworks/ui';
import { ballotStyleHasPrecinctOrSplit } from '@votingworks/utils';

export const NON_PARTISAN_OPTION_VALUE = '__NON_PARTISAN__';

export interface PartyOption {
  readonly label: string;
  readonly value: PartyId | typeof NON_PARTISAN_OPTION_VALUE;
}

export function partyIdFromOptionValue(value: string): PartyId | undefined {
  if (!value || value === NON_PARTISAN_OPTION_VALUE) return undefined;
  return value;
}

export function getPartyOptions(params: {
  election: Election;
  precinctId?: string;
  splitId?: string;
}): PartyOption[] {
  if (getPrimaryElectionType(params.election) !== 'closed') return [];
  if (!params.precinctId) return [];

  const precinctOrSplit = findPrecinctOrSplit(params.election.precincts, {
    precinctId: params.precinctId,
    splitId: params.splitId,
  });
  if (!precinctOrSplit) return [];

  const uniquePartyIds = new Set<string | undefined>();
  for (const bs of params.election.ballotStyles) {
    if (!ballotStyleHasPrecinctOrSplit(bs, precinctOrSplit)) continue;
    uniquePartyIds.add(bs.partyId);
  }

  const options: PartyOption[] = [];
  for (const party of params.election.parties) {
    if (!uniquePartyIds.has(party.id)) continue;
    options.push({ label: party.name, value: party.id });
  }

  if (uniquePartyIds.has(undefined)) {
    options.push({
      label: getNonPartisanBallotLabel(),
      value: NON_PARTISAN_OPTION_VALUE,
    });
  }

  return options;
}

export function isPrinterReady(printer: PrinterStatus): boolean {
  return printer.connected && !getBlockingPrinterStateReason(printer);
}
