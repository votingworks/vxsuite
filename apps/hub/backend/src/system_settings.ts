import type { SystemSettings } from '@votingworks/types';
import { stateDefaultSystemSettings } from '@votingworks/election-definition-backend';
import { type Jurisdiction, resultsReportingUrl } from './types.ts';

export function defaultSystemSettings(
  jurisdiction: Jurisdiction
): SystemSettings {
  return stateDefaultSystemSettings(jurisdiction.stateCode, {
    quickResultsReportingUrl: resultsReportingUrl(),
  });
}
