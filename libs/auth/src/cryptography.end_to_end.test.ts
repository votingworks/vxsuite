import { Buffer } from 'node:buffer';
import { expect, test } from 'vitest';
import { Readable } from 'node:stream';
import { DEV_MACHINE_ID, TEST_JURISDICTION } from '@votingworks/types';

import { getTestFilePath } from '../test/utils.ts';
import {
  CERT_EXPIRY_IN_DAYS,
  constructCardCertSubject,
  constructMachineCertSubject,
  parseCert,
} from './certs.ts';
import {
  createCert,
  decryptAes256Batch,
  encryptAes256Batch,
  extractPublicKeyFromCert,
  generateRandomAes256Key,
  openssl,
  publicKeyDerToPem,
  signMessage,
  verifyFirstCertWasSignedBySecondCert,
  verifySignature,
} from './cryptography.ts';

/**
 * Whereas cryptography.test.ts focuses on code coverage, cryptography.end_to_end.test.ts uses no
 * mocks and verifies:
 * - The complex control flows of createCert and signMessage
 * - The correctness of OpenSSL commands
 */

test('createCert end-to-end - machine cert', async () => {
  const vxCertAuthorityCertPath = getTestFilePath({
    fileType: 'vx-cert-authority-cert.pem',
  });
  const vxPrivateKeyPath = getTestFilePath({
    fileType: 'vx-private-key.pem',
  });
  const vxAdminPrivateKeyPath = getTestFilePath({
    fileType: 'vx-admin-private-key.pem',
  });

  const vxAdminCertAuthorityCert = await createCert({
    certKeyInput: {
      type: 'private',
      key: { source: 'file', path: vxAdminPrivateKeyPath },
    },
    certSubject: constructMachineCertSubject({
      machineType: 'admin',
      machineId: DEV_MACHINE_ID,
      jurisdiction: TEST_JURISDICTION,
    }),
    certType: 'cert_authority_cert',
    expiryInDays: CERT_EXPIRY_IN_DAYS.DEV,
    signingCertAuthorityCertPath: vxCertAuthorityCertPath,
    signingPrivateKey: { source: 'file', path: vxPrivateKeyPath },
  });
  await verifyFirstCertWasSignedBySecondCert(
    vxAdminCertAuthorityCert,
    vxCertAuthorityCertPath
  );
  const certDetails = await parseCert(vxAdminCertAuthorityCert);
  expect(certDetails).toEqual({
    component: 'admin',
    machineId: DEV_MACHINE_ID,
    jurisdiction: TEST_JURISDICTION,
  });
});

test('createCert end-to-end - card cert', async () => {
  const vxAdminCertAuthorityCertPath = getTestFilePath({
    fileType: 'vx-admin-cert-authority-cert.pem',
  });
  const vxAdminPrivateKeyPath = getTestFilePath({
    fileType: 'vx-admin-private-key.pem',
  });
  const cardIdentityPublicKeyPath = getTestFilePath({
    fileType: 'card-identity-public-key.der',
    cardType: 'system-administrator',
  });

  const cardIdentityCert = await createCert({
    certKeyInput: {
      type: 'public',
      key: {
        source: 'inline',
        content: (await publicKeyDerToPem(cardIdentityPublicKeyPath)).toString(
          'utf-8'
        ),
      },
    },
    certSubject: constructCardCertSubject({
      user: {
        role: 'system_administrator',
        jurisdiction: TEST_JURISDICTION,
        programmingMachineType: 'admin',
      },
    }),
    certType: 'standard_cert',
    expiryInDays: CERT_EXPIRY_IN_DAYS.DEV,
    signingCertAuthorityCertPath: vxAdminCertAuthorityCertPath,
    signingPrivateKey: { source: 'file', path: vxAdminPrivateKeyPath },
  });
  await verifyFirstCertWasSignedBySecondCert(
    cardIdentityCert,
    vxAdminCertAuthorityCertPath
  );
  const certDetails = await parseCert(cardIdentityCert);
  expect(certDetails).toEqual({
    component: 'card',
    cardType: 'system-administrator',
    jurisdiction: TEST_JURISDICTION,
  });
});

test('signMessage end-to-end', async () => {
  const vxScanCertPath = getTestFilePath({ fileType: 'vx-scan-cert.pem' });
  const vxScanPrivateKeyPath = getTestFilePath({
    fileType: 'vx-scan-private-key.pem',
  });

  const messageSignature = await signMessage({
    message: Readable.from('abcd'),
    signingPrivateKey: { source: 'file', path: vxScanPrivateKeyPath },
  });
  const vxScanPublicKey = await extractPublicKeyFromCert(vxScanCertPath);
  await verifySignature({
    message: Readable.from('abcd'),
    messageSignature,
    publicKey: vxScanPublicKey,
  });

  // Large Buffer stdin when openssl exits early (empty signature) rejects cleanly instead of crashing with EPIPE
  await expect(
    verifySignature({
      message: Buffer.alloc(256 * 1024, 0x61),
      messageSignature: Buffer.of(),
      publicKey: vxScanPublicKey,
    })
  ).rejects.toThrow();
});

test('AES batch encryption/decryption end-to-end and OpenSSL interop', async () => {
  const key = await generateRandomAes256Key();
  const messages = ['', 'a', 'test-message', 'audit-000001', '123456789012345'];

  expect(await encryptAes256Batch(key, [])).toEqual([]);
  expect(await decryptAes256Batch(key, [])).toEqual([]);

  const batchEncrypted = await encryptAes256Batch(key, messages);
  expect(batchEncrypted).toEqual(await encryptAes256Batch(key, messages));
  expect(batchEncrypted).not.toEqual(messages);

  // Verify PKCS#7 padding matches OpenSSL's default AES-256-ECB encryption byte-for-byte
  const singleOpensslEncrypted = await Promise.all(
    messages.map(async (m) =>
      (
        await openssl(['enc', '-aes-256-ecb', '-K', key], {
          stdin: Buffer.from(m, 'utf-8'),
        })
      ).toString('base64')
    )
  );
  expect(batchEncrypted).toEqual(singleOpensslEncrypted);

  const batchDecrypted = await decryptAes256Batch(key, batchEncrypted);
  expect(batchDecrypted).toEqual(messages);

  // Decrypting with a wrong key should fail PKCS#7 padding validation
  const wrongKey = await generateRandomAes256Key();
  await expect(decryptAes256Batch(wrongKey, batchEncrypted)).rejects.toThrow();
});
