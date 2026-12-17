import type { BallotStyleId, ElectionId, PrecinctId } from '@votingworks/types';
import type {
  ManualTallyFormContestParams,
  ManualTallyFormParams,
} from './config/types.ts';

export const routerPaths = {
  root: '/',
  advanced: '/advanced',
  election: '/election',
  electionDefinition: '/election-definition',
  electionDefinitionForElection: (electionId: ElectionId): string =>
    `/election-definition/${electionId}`,
  electionDefinitionInfo: (electionId: ElectionId): string =>
    `/election-definition/${electionId}/info`,
  electionDefinitionDistricts: (electionId: ElectionId): string =>
    `/election-definition/${electionId}/districts`,
  electionDefinitionPrecincts: (electionId: ElectionId): string =>
    `/election-definition/${electionId}/precincts`,
  electionDefinitionPollingPlaces: (electionId: ElectionId): string =>
    `/election-definition/${electionId}/polling-places`,
  electionDefinitionParties: (electionId: ElectionId): string =>
    `/election-definition/${electionId}/parties`,
  electionDefinitionContests: (electionId: ElectionId): string =>
    `/election-definition/${electionId}/contests`,
  electionDefinitionRegisteredVoterCounts: (electionId: ElectionId): string =>
    `/election-definition/${electionId}/registered-voters`,
  translations: '/translations',
  translationsForElection: (electionId: ElectionId): string =>
    `/translations/${electionId}`,
  audio: '/audio',
  audioForElection: (electionId: ElectionId): string => `/audio/${electionId}`,
  proofBallots: '/proof-ballots',
  proofBallotsForElection: (electionId: ElectionId): string =>
    `/proof-ballots/${electionId}`,
  proofBallotsBallotStyles: (electionId: ElectionId): string =>
    `/proof-ballots/${electionId}/ballot-styles`,
  proofBallotsBallotLayout: (electionId: ElectionId): string =>
    `/proof-ballots/${electionId}/layout`,
  proofBallotsViewBallot: (
    electionId: ElectionId,
    ballotStyleId: BallotStyleId,
    precinctId: PrecinctId
  ): string => `/proof-ballots/${electionId}/${ballotStyleId}/${precinctId}`,
  finalize: '/finalize',
  finalizeForElection: (electionId: ElectionId): string =>
    `/finalize/${electionId}`,
  smartcards: '/smartcards',
  tally: '/tally',
  tallyCvrs: '/tally/cvrs',
  tallyScanners: '/tally/scanners',
  tallyManual: '/tally/manual',
  tallyManualForm: ({
    precinctId,
    ballotStyleGroupId,
    votingMethod,
  }: ManualTallyFormParams): string =>
    `/tally/manual/${ballotStyleGroupId}/${votingMethod}/${precinctId}`,
  tallyManualFormContest: ({
    precinctId,
    ballotStyleGroupId,
    votingMethod,
    contestId,
  }: ManualTallyFormContestParams): string =>
    `/tally/manual/${ballotStyleGroupId}/${votingMethod}/${precinctId}/${contestId}`,
  reports: '/reports',
  tallyFullReport: '/reports/tally/full',
  tallySinglePrecinctReport: `/reports/tally/precinct`,
  tallyAllPrecinctsReport: `/reports/tally/all-precincts`,
  tallyReportBuilder: `/reports/tally/builder`,
  ballotCountReportBuilder: `/reports/ballot-count/builder`,
  ballotCountReportPrecinct: '/reports/ballot-count/precinct',
  ballotCountReportVotingMethod: '/reports/ballot-count/voting-method',
  tallyWriteInReport: '/reports/tally-reports/writein',
  writeInImageReport: '/reports/write-in-image',
  voterTurnoutReport: '/reports/voter-turnout',
  editRegisteredVoterCounts: '/reports/voter-turnout/edit',
  sendTallyReports: '/reports/send-tally',
  adjudication: '/adjudication',
  adjudicationCandidates: '/adjudication/candidates',
  ballotAdjudication: '/adjudication/ballots',
  ballotAdjudicationEscalated: '/adjudication/ballots/escalated',
  settings: '/settings',
  hardwareDiagnostics: '/hardware-diagnostics',
  system: '/system',
} as const;
