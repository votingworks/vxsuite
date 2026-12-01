import type { Id } from './generic.ts';
import type { LanguageCode } from './language_code.ts';

export interface BallotPrintCount {
  ballotStyleId: Id;
  precinctOrSplitName: string;
  precinctId: Id;
  partyName?: string;
  languageCode: LanguageCode;
  absenteeCount: number;
  precinctCount: number;
  totalCount: number;
}
