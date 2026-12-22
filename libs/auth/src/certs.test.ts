import { Buffer } from 'node:buffer';
import * as fs from 'node:fs/promises';
import { expect, test } from 'vitest';
import { assert, DateWithoutTime } from '@votingworks/basics';
import {
  DEV_MACHINE_ID,
  type ElectionKey,
  TEST_JURISDICTION,
} from '@votingworks/types';

import { getTestFilePath } from '../test/utils.ts';
import type { ProgrammedCardDetails } from './card.ts';
import {
  type CardCustomCertFields,
  certDetailsToCardDetails,
  constructCardCertSubject,
  constructCardCertSubjectWithoutJurisdictionAndCardType,
  constructMachineCertSubject,
  type CustomCertFields,
  type MachineCustomCertFields,
  type MachineType,
  parseCert,
  parseCertSubject,
} from './certs.ts';

const electionId = 'rhr6fw5qb077';
const electionDate = '2024-07-10';
const electionKey: ElectionKey = {
  id: electionId,
  date: new DateWithoutTime(electionDate),
};
const jurisdiction = TEST_JURISDICTION;

test('parseCert parses real PEM certificate', async () => {
  const cert = await fs.readFile(
    getTestFilePath({ fileType: 'vx-admin-cert-authority-cert.pem' })
  );
  expect(parseCert(cert)).toEqual({
    component: 'admin',
    machineId: DEV_MACHINE_ID,
    jurisdiction: 'jurisdiction',
  });
});

test('parseCert rejects invalid certificate bytes', () => {
  expect(() => parseCert(Buffer.from('not-a-cert'))).toThrow();
});

test.each<{ subject: string; expectedCustomCertFields: CustomCertFields }>([
  {
    subject: [
      'C=US',
      'ST=CA',
      'O=VotingWorks',
      '1.3.6.1.4.1.59817.1=admin',
      `1.3.6.1.4.1.59817.6=${DEV_MACHINE_ID}`,
      `1.3.6.1.4.1.59817.2=${jurisdiction}`,
    ].join('\n'),
    expectedCustomCertFields: {
      component: 'admin',
      machineId: DEV_MACHINE_ID,
      jurisdiction,
    },
  },
  {
    subject: [
      'C=US',
      'ST=CA',
      'O=VotingWorks',
      '1.3.6.1.4.1.59817.1=card',
      `1.3.6.1.4.1.59817.2=${jurisdiction}`,
      '1.3.6.1.4.1.59817.3=system-administrator',
    ].join('\n'),
    expectedCustomCertFields: {
      component: 'card',
      jurisdiction,
      cardType: 'system-administrator',
    },
  },
  {
    subject: [
      'C=US',
      'ST=CA',
      'O=VotingWorks',
      '1.3.6.1.4.1.59817.1=card',
      `1.3.6.1.4.1.59817.2=${jurisdiction}`,
      '1.3.6.1.4.1.59817.3=election-manager',
      `1.3.6.1.4.1.59817.4=${electionId}`,
      `1.3.6.1.4.1.59817.5=${electionDate}`,
    ].join('\n'),
    expectedCustomCertFields: {
      component: 'card',
      jurisdiction,
      cardType: 'election-manager',
      electionId,
      electionDate,
    },
  },
])('parseCertSubject', ({ subject, expectedCustomCertFields }) => {
  expect(parseCertSubject(subject)).toEqual(expectedCustomCertFields);
});

test.each<{ description: string; subject: string }>([
  {
    description: 'malformed subject line',
    subject: 'not-a-key-value-pair',
  },
  {
    description: 'invalid component',
    subject: [
      'C=US',
      'ST=CA',
      'O=VotingWorks',
      '1.3.6.1.4.1.59817.1=invalid-component',
      `1.3.6.1.4.1.59817.2=${jurisdiction}`,
    ].join('\n'),
  },
  {
    description: 'invalid card type',
    subject: [
      'C=US',
      'ST=CA',
      'O=VotingWorks',
      '1.3.6.1.4.1.59817.1=card',
      `1.3.6.1.4.1.59817.2=${jurisdiction}`,
      '1.3.6.1.4.1.59817.3=invalid-card-type',
    ].join('\n'),
  },
  {
    description: 'missing component',
    subject: [
      'C=US',
      'ST=CA',
      'O=VotingWorks',
      `1.3.6.1.4.1.59817.2=${jurisdiction}`,
    ].join('\n'),
  },
  {
    description: 'missing jurisdiction on VxAdmin cert',
    subject: [
      'C=US',
      'ST=CA',
      'O=VotingWorks',
      '1.3.6.1.4.1.59817.1=admin',
      `1.3.6.1.4.1.59817.6=${DEV_MACHINE_ID}`,
    ].join('\n'),
  },
  {
    description: 'missing jurisdiction on card cert',
    subject: [
      'C=US',
      'ST=CA',
      'O=VotingWorks',
      '1.3.6.1.4.1.59817.1=card',
    ].join('\n'),
  },
  {
    description: 'missing card type on card cert',
    subject: [
      'C=US',
      'ST=CA',
      'O=VotingWorks',
      '1.3.6.1.4.1.59817.1=card',
      `1.3.6.1.4.1.59817.2=${jurisdiction}`,
    ].join('\n'),
  },
  {
    description: 'missing election id and date on election card cert',
    subject: [
      'C=US',
      'ST=CA',
      'O=VotingWorks',
      '1.3.6.1.4.1.59817.1=card',
      `1.3.6.1.4.1.59817.2=${jurisdiction}`,
      '1.3.6.1.4.1.59817.3=election-manager',
    ].join('\n'),
  },
  {
    description: 'missing election date on election card cert',
    subject: [
      'C=US',
      'ST=CA',
      'O=VotingWorks',
      '1.3.6.1.4.1.59817.1=card',
      `1.3.6.1.4.1.59817.2=${jurisdiction}`,
      '1.3.6.1.4.1.59817.3=election-manager',
      `1.3.6.1.4.1.59817.4=${electionId}`,
    ].join('\n'),
  },
  {
    description: 'missing election id on election card cert',
    subject: [
      'C=US',
      'ST=CA',
      'O=VotingWorks',
      '1.3.6.1.4.1.59817.1=card',
      `1.3.6.1.4.1.59817.2=${jurisdiction}`,
      '1.3.6.1.4.1.59817.3=election-manager',
      `1.3.6.1.4.1.59817.5=${electionDate}`,
    ].join('\n'),
  },
])('parseCertSubject validation - $description', ({ subject }) => {
  expect(() => parseCertSubject(subject)).toThrow();
});

test.each<{
  description: string;
  cardIdentityCertDetails: CardCustomCertFields;
  programmingMachineCertAuthorityCertDetails?: MachineCustomCertFields;
  expectedProgrammedCardDetails: ProgrammedCardDetails;
}>([
  {
    description: 'vendor user',
    cardIdentityCertDetails: {
      component: 'card',
      jurisdiction,
      cardType: 'vendor',
    },
    expectedProgrammedCardDetails: {
      user: {
        role: 'vendor',
        jurisdiction,
      },
    },
  },
  {
    description: 'system administrator',
    cardIdentityCertDetails: {
      component: 'card',
      jurisdiction,
      cardType: 'system-administrator',
    },
    programmingMachineCertAuthorityCertDetails: {
      component: 'admin',
      jurisdiction,
      machineId: DEV_MACHINE_ID,
    },
    expectedProgrammedCardDetails: {
      user: {
        role: 'system_administrator',
        jurisdiction,
        programmingMachineType: 'admin',
      },
    },
  },
  {
    description: 'election manager',
    cardIdentityCertDetails: {
      component: 'card',
      jurisdiction,
      cardType: 'election-manager',
      electionId,
      electionDate,
    },
    programmingMachineCertAuthorityCertDetails: {
      component: 'admin',
      jurisdiction,
      machineId: DEV_MACHINE_ID,
    },
    expectedProgrammedCardDetails: {
      user: {
        role: 'election_manager',
        jurisdiction,
        programmingMachineType: 'admin',
        electionKey: {
          id: electionId,
          date: new DateWithoutTime(electionDate),
        },
      },
    },
  },
  {
    description: 'poll worker',
    cardIdentityCertDetails: {
      component: 'card',
      jurisdiction,
      cardType: 'poll-worker',
      electionId,
      electionDate,
    },
    programmingMachineCertAuthorityCertDetails: {
      component: 'admin',
      jurisdiction,
      machineId: DEV_MACHINE_ID,
    },
    expectedProgrammedCardDetails: {
      user: {
        role: 'poll_worker',
        jurisdiction,
        programmingMachineType: 'admin',
        electionKey: {
          id: electionId,
          date: new DateWithoutTime(electionDate),
        },
      },
      hasPin: false,
    },
  },
  {
    description: 'poll worker with PIN',
    cardIdentityCertDetails: {
      component: 'card',
      jurisdiction,
      cardType: 'poll-worker-with-pin',
      electionId,
      electionDate,
    },
    programmingMachineCertAuthorityCertDetails: {
      component: 'admin',
      jurisdiction,
      machineId: DEV_MACHINE_ID,
    },
    expectedProgrammedCardDetails: {
      user: {
        role: 'poll_worker',
        jurisdiction,
        programmingMachineType: 'admin',
        electionKey: {
          id: electionId,
          date: new DateWithoutTime(electionDate),
        },
      },
      hasPin: true,
    },
  },
  {
    description: 'VxPollBook user',
    cardIdentityCertDetails: {
      component: 'card',
      jurisdiction,
      cardType: 'system-administrator',
    },
    programmingMachineCertAuthorityCertDetails: {
      component: 'poll-book',
      jurisdiction,
      machineId: DEV_MACHINE_ID,
    },
    expectedProgrammedCardDetails: {
      user: {
        role: 'system_administrator',
        jurisdiction,
        programmingMachineType: 'poll-book',
      },
    },
  },
])(
  'certDetailsToCardDetails - $description',
  ({
    cardIdentityCertDetails,
    programmingMachineCertAuthorityCertDetails,
    expectedProgrammedCardDetails,
  }) => {
    if (cardIdentityCertDetails.cardType === 'vendor') {
      expect(certDetailsToCardDetails(cardIdentityCertDetails)).toEqual(
        expectedProgrammedCardDetails
      );
    } else {
      assert(programmingMachineCertAuthorityCertDetails !== undefined);
      expect(
        certDetailsToCardDetails(
          cardIdentityCertDetails,
          programmingMachineCertAuthorityCertDetails
        )
      ).toEqual(expectedProgrammedCardDetails);
    }
  }
);

test.each<{
  cardDetails: ProgrammedCardDetails;
  expectedSubject: string;
}>([
  {
    cardDetails: {
      user: { role: 'vendor', jurisdiction },
    },
    expectedSubject:
      '/C=US/ST=CA/O=VotingWorks' +
      '/1.3.6.1.4.1.59817.1=card' +
      `/1.3.6.1.4.1.59817.2=${jurisdiction}` +
      '/1.3.6.1.4.1.59817.3=vendor/',
  },
  {
    cardDetails: {
      user: {
        role: 'system_administrator',
        jurisdiction,
        programmingMachineType: 'admin',
      },
    },
    expectedSubject:
      '/C=US/ST=CA/O=VotingWorks' +
      '/1.3.6.1.4.1.59817.1=card' +
      `/1.3.6.1.4.1.59817.2=${jurisdiction}` +
      '/1.3.6.1.4.1.59817.3=system-administrator/',
  },
  {
    cardDetails: {
      user: {
        role: 'election_manager',
        jurisdiction,
        programmingMachineType: 'admin',
        electionKey,
      },
    },
    expectedSubject:
      '/C=US/ST=CA/O=VotingWorks' +
      '/1.3.6.1.4.1.59817.1=card' +
      `/1.3.6.1.4.1.59817.2=${jurisdiction}` +
      '/1.3.6.1.4.1.59817.3=election-manager' +
      `/1.3.6.1.4.1.59817.4=${electionId}` +
      `/1.3.6.1.4.1.59817.5=${electionDate}/`,
  },
  {
    cardDetails: {
      user: {
        role: 'poll_worker',
        jurisdiction,
        programmingMachineType: 'admin',
        electionKey,
      },
      hasPin: false,
    },
    expectedSubject:
      '/C=US/ST=CA/O=VotingWorks' +
      '/1.3.6.1.4.1.59817.1=card' +
      `/1.3.6.1.4.1.59817.2=${jurisdiction}` +
      '/1.3.6.1.4.1.59817.3=poll-worker' +
      `/1.3.6.1.4.1.59817.4=${electionId}` +
      `/1.3.6.1.4.1.59817.5=${electionDate}/`,
  },
  {
    cardDetails: {
      user: {
        role: 'poll_worker',
        jurisdiction,
        programmingMachineType: 'admin',
        electionKey,
      },
      hasPin: true,
    },
    expectedSubject:
      '/C=US/ST=CA/O=VotingWorks' +
      '/1.3.6.1.4.1.59817.1=card' +
      `/1.3.6.1.4.1.59817.2=${jurisdiction}` +
      '/1.3.6.1.4.1.59817.3=poll-worker-with-pin' +
      `/1.3.6.1.4.1.59817.4=${electionId}` +
      `/1.3.6.1.4.1.59817.5=${electionDate}/`,
  },
])('constructCardCertSubject', ({ cardDetails, expectedSubject }) => {
  expect(constructCardCertSubject(cardDetails)).toEqual(expectedSubject);
});

test('constructCardCertSubjectWithoutJurisdictionAndCardType', () => {
  expect(constructCardCertSubjectWithoutJurisdictionAndCardType()).toEqual(
    '/C=US/ST=CA/O=VotingWorks/1.3.6.1.4.1.59817.1=card/'
  );
});

test.each<{
  machineType: MachineType;
  jurisdiction?: string;
  expectedSubject: string;
}>([
  {
    machineType: 'admin',
    jurisdiction,
    expectedSubject:
      '/C=US/ST=CA/O=VotingWorks' +
      '/1.3.6.1.4.1.59817.1=admin' +
      `/1.3.6.1.4.1.59817.6=${DEV_MACHINE_ID}` +
      `/1.3.6.1.4.1.59817.2=${jurisdiction}/`,
  },
  {
    machineType: 'central-scan',
    jurisdiction: undefined,
    expectedSubject:
      '/C=US/ST=CA/O=VotingWorks' +
      '/1.3.6.1.4.1.59817.1=central-scan' +
      `/1.3.6.1.4.1.59817.6=${DEV_MACHINE_ID}/`,
  },
  {
    machineType: 'mark',
    jurisdiction: undefined,
    expectedSubject:
      '/C=US/ST=CA/O=VotingWorks' +
      '/1.3.6.1.4.1.59817.1=mark' +
      `/1.3.6.1.4.1.59817.6=${DEV_MACHINE_ID}/`,
  },
  {
    machineType: 'mark-scan',
    jurisdiction: undefined,
    expectedSubject:
      '/C=US/ST=CA/O=VotingWorks' +
      '/1.3.6.1.4.1.59817.1=mark-scan' +
      `/1.3.6.1.4.1.59817.6=${DEV_MACHINE_ID}/`,
  },
  {
    machineType: 'scan',
    jurisdiction: undefined,
    expectedSubject:
      '/C=US/ST=CA/O=VotingWorks' +
      '/1.3.6.1.4.1.59817.1=scan' +
      `/1.3.6.1.4.1.59817.6=${DEV_MACHINE_ID}/`,
  },
  {
    machineType: 'print',
    jurisdiction: undefined,
    expectedSubject:
      '/C=US/ST=CA/O=VotingWorks' +
      '/1.3.6.1.4.1.59817.1=print' +
      `/1.3.6.1.4.1.59817.6=${DEV_MACHINE_ID}/`,
  },
])(
  'constructMachineCertSubject - $machineType',
  ({ machineType, jurisdiction: testCaseJurisdiction, expectedSubject }) => {
    expect(
      constructMachineCertSubject({
        machineType,
        machineId: DEV_MACHINE_ID,
        jurisdiction: testCaseJurisdiction,
      })
    ).toEqual(expectedSubject);
  }
);

test.each<{
  description: string;
  machineType: MachineType;
  jurisdiction?: string;
}>([
  {
    description: 'missing jurisdiction for VxAdmin',
    machineType: 'admin',
    jurisdiction: undefined,
  },
  {
    description: 'missing jurisdiction for VxPollBook',
    machineType: 'poll-book',
    jurisdiction: undefined,
  },
  {
    description: 'provided unneeded jurisdiction for VxCentralScan',
    machineType: 'central-scan',
    jurisdiction,
  },
  {
    description: 'provided unneeded jurisdiction for VxMark',
    machineType: 'mark',
    jurisdiction,
  },
  {
    description: 'provided unneeded jurisdiction for VxMarkScan',
    machineType: 'mark-scan',
    jurisdiction,
  },
  {
    description: 'provided unneeded jurisdiction for VxScan',
    machineType: 'scan',
    jurisdiction,
  },
  {
    description: 'provided unneeded jurisdiction for VxPrint',
    machineType: 'print',
    jurisdiction,
  },
])(
  'constructMachineCertSubject validation - $description',
  ({ machineType, jurisdiction: testCaseJurisdiction }) => {
    expect(() =>
      constructMachineCertSubject({
        machineType,
        machineId: DEV_MACHINE_ID,
        jurisdiction: testCaseJurisdiction,
      })
    ).toThrow();
  }
);
