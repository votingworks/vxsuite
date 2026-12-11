import { loadEnvVarsFromDotenvFiles } from '@votingworks/backend';
import util from 'node:util';
import { resolve } from 'node:path';
import { BaseLogger, LogSource } from '@votingworks/logging';
import { assert, assertDefined } from '@votingworks/basics';
import { safeParse, SoftwareVersionSchema } from '@votingworks/types';
import { StateCodeSchema } from '@votingworks/election-definition-backend';
import { generateId } from '@votingworks/utils';
import { createWorkspace } from '../workspace.ts';
import { WORKSPACE } from '../globals.ts';
import type { Jurisdiction } from '../types.ts';

const USAGE = `Usage: pnpm create-jurisdiction --organizationId=<organizationId> --stateCode=<stateCode> --softwareVersion=<softwareVersion> "<name>"`;

async function main(): Promise<void> {
  loadEnvVarsFromDotenvFiles();
  const {
    positionals: [name],
    values: { organizationId, stateCode, softwareVersion },
  } = util.parseArgs({
    allowPositionals: true,
    args: process.argv.slice(2),
    options: {
      organizationId: { type: 'string' },
      stateCode: { type: 'string' },
      softwareVersion: { type: 'string' },
    },
  });
  if (!(name && organizationId && stateCode && softwareVersion)) {
    console.log(USAGE);
    process.exit(0);
  }

  const workspace = createWorkspace(
    resolve(assertDefined(WORKSPACE)),
    new BaseLogger(LogSource.VxHubService)
  );

  const organization = await workspace.store.getOrganization(organizationId);

  const stateCodeParsed = safeParse(StateCodeSchema, stateCode).assertOk(
    'Invalid state code'
  );
  assert(
    stateCodeParsed !== 'SLI',
    'SLI is a VxAdmin machine state; use the SLI organization in VxHub'
  );

  const softwareVersionParsed = safeParse(
    SoftwareVersionSchema,
    softwareVersion
  ).assertOk('Invalid software version');

  const jurisdiction: Jurisdiction = {
    id: generateId(),
    name,
    stateCode: stateCodeParsed,
    organization,
    softwareVersion: softwareVersionParsed,
  };

  await workspace.store.createJurisdiction(jurisdiction);

  console.log('✅ Jurisdiction created:', jurisdiction);
}

main()
  .then(() => process.exit(0))
  .catch((error) => {
    console.error(error);
    process.exit(1);
  });
