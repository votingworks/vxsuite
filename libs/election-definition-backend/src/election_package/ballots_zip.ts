import { BALLOT_MODES, type BallotMode } from '@votingworks/types';

export function ballotsZipFileName(
  ballotMode: BallotMode,
  formattedBallotHash: string
): string {
  return `${ballotMode}-ballots-${formattedBallotHash}.zip`;
}

export function isBallotsZipFileName(fileName: string): boolean {
  return (
    fileName.endsWith('.zip') &&
    BALLOT_MODES.some((ballotMode) =>
      fileName.startsWith(`${ballotMode}-ballots-`)
    )
  );
}
