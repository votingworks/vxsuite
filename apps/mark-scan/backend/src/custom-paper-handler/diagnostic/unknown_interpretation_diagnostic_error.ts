import type { PageInterpretationType } from '@votingworks/types';
import { DiagnosticError } from './diagnostic_error.ts';

export class UnknownInterpretationDiagnosticError extends DiagnosticError {
  constructor(interpretationType: PageInterpretationType) {
    super(`Unexpected test ballot interpretation: ${interpretationType}`);
  }
}
