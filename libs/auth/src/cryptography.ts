import { Buffer } from 'node:buffer';
import * as fs from 'node:fs/promises';
import path from 'node:path';
import type { Stream } from 'node:stream';
import { type FileResult, fileSync } from 'tmp';
import { z } from 'zod/v4';
import { assert } from '@votingworks/basics';
import {
  type FileKey,
  FileKeySchema,
  type InlineKey,
  InlineKeySchema,
  opensslKeyParams,
  type TpmKey,
  TpmKeySchema,
} from './keys.ts';
import { runCommand } from './shell.ts';

/**
 * The static header for a public key in DER format
 */
export const PUBLIC_KEY_IN_DER_FORMAT_HEADER = Buffer.of(
  0x30,
  0x59,
  0x30,
  0x13,
  0x06,
  0x07,
  0x2a,
  0x86,
  0x48,
  0xce,
  0x3d,
  0x02,
  0x01,
  0x06,
  0x08,
  0x2a,
  0x86,
  0x48,
  0xce,
  0x3d,
  0x03,
  0x01,
  0x07,
  0x03,
  0x42,
  0x00
);

/**
 * When creating card certs, we use a throwaway private key to create the cert signing request
 * since we can't access/use Java Card private keys for this purpose. We set the cert key using
 * -force_pubkey in this case.
 */
const THROWAWAY_PRIVATE_KEY = `-----BEGIN EC PRIVATE KEY-----
MHcCAQEEIBf6X2JisC7M+vYNi2RPaHrDUGPGZxtY5sYszU6RAgsqoAoGCCqGSM49
AwEHoUQDQgAEHAj1wCr6aDNph19ibxPgmkbLTAje0o7XhrQIlmmgFMS06wxaP8NA
6gRPXUxm7gTFKR9PU6lMMBD8FMzmjBC0iA==
-----END EC PRIVATE KEY-----
`;

type OpensslParam = string | Buffer;

/**
 * A convenience function for OpenSSL shell commands. For file params, accepts Buffers containing
 * the file's contents. Writes these Buffers to temporary files and deletes these files after
 * completion of the OpenSSL command.
 *
 * The returned promise resolves if the shell command's exit status is 0 and rejects otherwise
 * (OpenSSL cert and signature verification commands return non-zero exit statuses when
 * verification fails). The promise also rejects if cleanup of temporary files fails.
 *
 * Sample usage:
 * await openssl(['verify', '-CAfile', '/path/to/cert/authority/cert.pem', certToVerifyAsBuffer]);
 */
export async function openssl(
  params: OpensslParam[],
  { stdin }: { stdin?: Stream | Buffer } = {}
): Promise<Buffer> {
  const processedParams: string[] = [];
  const tempFileResults: FileResult[] = [];
  for (const param of params) {
    if (Buffer.isBuffer(param)) {
      const tempFile = fileSync();
      await fs.writeFile(tempFile.name, param);
      processedParams.push(tempFile.name);
      tempFileResults.push(tempFile);
    } else {
      processedParams.push(param);
    }
  }

  let stdout: Buffer;
  try {
    stdout = await runCommand(['openssl', ...processedParams], { stdin });
  } finally {
    for (const tempFile of tempFileResults) {
      tempFile.removeCallback();
    }
  }
  return stdout;
}

/**
 * Returns the path to the VotingWorks-specific extension of the default OpenSSL config file
 */
export function getConfigFilePath({ usingTpm }: { usingTpm: boolean }): string {
  return usingTpm
    ? path.join(import.meta.dirname, '../config/openssl.vx-tpm.cnf')
    : path.join(import.meta.dirname, '../config/openssl.vx.cnf');
}

/**
 * An alias for clarity
 */
type FilePathOrBuffer = string | Buffer;

/**
 * Converts a cert in DER format to PEM format
 */
export function certDerToPem(cert: FilePathOrBuffer): Promise<Buffer> {
  return openssl(['x509', '-inform', 'DER', '-outform', 'PEM', '-in', cert]);
}

/**
 * Converts a cert in PEM format to DER format
 */
export function certPemToDer(cert: FilePathOrBuffer): Promise<Buffer> {
  return openssl(['x509', '-inform', 'PEM', '-outform', 'DER', '-in', cert]);
}

/**
 * Converts an ECC public key in DER format to PEM format
 */
export function publicKeyDerToPem(
  publicKey: FilePathOrBuffer
): Promise<Buffer> {
  return openssl([
    'ec',
    '-inform',
    'DER',
    '-outform',
    'PEM',
    '-pubin',
    '-in',
    publicKey,
  ]);
}

/**
 * Converts an ECC public key in PEM format to DER format
 */
// Only used in a script so doesn't get covered by java_card.test.ts
// @coverage-exclude
export function publicKeyPemToDer(
  publicKey: FilePathOrBuffer
): Promise<Buffer> {
  return openssl([
    'ec',
    '-inform',
    'PEM',
    '-outform',
    'DER',
    '-pubin',
    '-in',
    publicKey,
  ]);
}

/**
 * Extracts a public key (in PEM format) from a cert (also in PEM format)
 */
export function extractPublicKeyFromCert(
  cert: FilePathOrBuffer
): Promise<Buffer> {
  return openssl(['x509', '-noout', '-pubkey', '-in', cert]);
}

const VERIFICATION_TIME_MARGIN_MINUTES = 10;

/**
 * Verifies that the first cert was signed by the second cert. Both certs should be in PEM format.
 * Throws an error if signature verification fails.
 */
export function verifyFirstCertWasSignedBySecondCert(
  cert1: Buffer,
  cert2: FilePathOrBuffer
): Promise<Buffer> {
  return openssl(
    [
      'verify',
      // Setting an -attime in the future allows for verification of certs issued on machines with
      // clocks slightly ahead of the current machine's. Such certs would otherwise be temporarily
      // rejected, until the current machine's clock catches up to the cert start time.
      '-attime',
      `${Math.floor(Date.now() / 1000) + VERIFICATION_TIME_MARGIN_MINUTES * 60}`,
      // -partial_chain allows for verification without a full cert chain, i.e., a chain of certs that
      // ends with a self-signed cert.
      '-partial_chain',
      '-CAfile',
      cert2,
    ],
    { stdin: cert1 }
  );
}

/**
 * Verifies a message signature against an original message using a public key (in PEM format).
 * Throws an error if signature verification fails.
 */
export async function verifySignature({
  message,
  messageSignature,
  publicKey,
}: {
  message: Buffer | Stream;
  messageSignature: FilePathOrBuffer;
  publicKey: FilePathOrBuffer;
}): Promise<void> {
  await openssl(
    ['dgst', '-sha256', '-verify', publicKey, '-signature', messageSignature],
    { stdin: message }
  );
}

//
// Cert creation functions
//

type CertType = 'cert_authority_cert' | 'standard_cert';

/**
 * Creates a cert signing request, or CSR
 */
export async function createCertSigningRequest({
  certKey,
  certSubject,
}: {
  certKey: FileKey | InlineKey | TpmKey;
  certSubject: string;
}): Promise<Buffer> {
  const usingTpm = certKey.source === 'tpm';
  const certSigningRequest = await openssl([
    'req',
    '-config',
    getConfigFilePath({ usingTpm }),
    '-new',
    ...opensslKeyParams('-key', certKey),
    '-subj',
    certSubject,
  ]);
  return certSigningRequest;
}

/**
 * A wrapper function for the manage-openssl-config script. See the script for more details.
 */
export async function manageOpensslConfig(
  action: 'override-for-tpm-use' | 'restore-default',
  options: { addSudo?: boolean } = {}
): Promise<void> {
  const manageOpensslConfigScriptPath = path.join(
    import.meta.dirname,
    '../src/intermediate-scripts/manage-openssl-config'
  );
  const command = [manageOpensslConfigScriptPath, action];
  await runCommand(
    // The explicit sudo often isn't necessary because this function is being called in the context of
    // another sudo operation already, like a createCert call using the TPM.
    options.addSudo ? ['sudo', ...command] : command
  );
}

/**
 * Creates a cert given a cert signing request, or CSR. Supports overriding the cert public key if
 * the private key of the public key to certify was unavailable at the time of CSR creation, and a
 * throwaway private key was used.
 */
export async function createCertGivenCertSigningRequest({
  certPublicKeyOverride,
  certSigningRequest,
  certType = 'standard_cert',
  expiryInDays,
  signingCertAuthorityCertPath,
  signingPrivateKey,
}: {
  certPublicKeyOverride?: Buffer;
  certSigningRequest: Buffer;
  certType?: CertType;
  expiryInDays: number;
  signingCertAuthorityCertPath: string;
  signingPrivateKey: FileKey | TpmKey;
}): Promise<Buffer> {
  const usingTpm = signingPrivateKey.source === 'tpm';
  let cert: Buffer;
  try {
    // The `openssl x509` command doesn't support the -config flag or OPENSSL_CONF environment
    // variable, so to use the TPM, we have to temporarily swap the default OpenSSL config file. We take
    // great care to restore the default config, using a finally block plus a fallback reset on
    // boot.
    // Note that we tried switching to the `openssl ca` command, which does support the -config
    // flag, but it doesn't support the -force_pubkey flag, which we need for card cert creation
    // because we don't have access to the card private keys nor is there an obvious API for
    // getting the card private keys to sign a CSR.
    if (usingTpm) {
      await manageOpensslConfig('override-for-tpm-use');
    }
    cert = await openssl([
      'x509',
      '-req',
      '-CA',
      signingCertAuthorityCertPath,
      ...opensslKeyParams('-CAkey', signingPrivateKey),
      '-CAcreateserial',
      '-CAserial',
      '/tmp/serial.txt',
      '-in',
      certSigningRequest,
      '-days',
      `${expiryInDays}`,
      ...(certPublicKeyOverride
        ? ['-force_pubkey', certPublicKeyOverride]
        : []),
      ...(certType === 'cert_authority_cert'
        ? ['-extfile', getConfigFilePath({ usingTpm }), '-extensions', 'v3_ca']
        : []),
    ]);
  } finally {
    if (usingTpm) {
      await manageOpensslConfig('restore-default');
    }
  }
  return cert;
}

/**
 * The input to createCert. All file keys, inline keys, and certs should be in PEM format.
 */
export interface CreateCertInput {
  /**
   * A private key should be provided when possible, but if the private key of the public key to
   * certify isn't available (as is the case for a key pair generated on a Java Card), the public
   * key is also acceptable. We set the cert key using -force_pubkey in this case.
   */
  certKeyInput:
    | { type: 'private'; key: FileKey }
    | { type: 'public'; key: InlineKey };
  certSubject: string;
  certType?: CertType;
  expiryInDays: number;
  signingCertAuthorityCertPath: string;
  signingPrivateKey: FileKey | TpmKey;
}

const CreateCertInputSchema: z.ZodSchema<CreateCertInput> = z.object({
  certKeyInput: z.union([
    z.object({ type: z.literal('private'), key: FileKeySchema }),
    z.object({ type: z.literal('public'), key: InlineKeySchema }),
  ]),
  certSubject: z.string(),
  certType: z
    .union([z.literal('cert_authority_cert'), z.literal('standard_cert')])
    .optional(),
  expiryInDays: z.number(),
  signingCertAuthorityCertPath: z.string(),
  signingPrivateKey: z.union([FileKeySchema, TpmKeySchema]),
});

/**
 * Parses a JSON string as a CreateCertInput, throwing an error if parsing fails
 */
export function parseCreateCertInput(value: string): CreateCertInput {
  return CreateCertInputSchema.parse(JSON.parse(value));
}

/**
 * A helper for createCert. Creates a cert, combining cert signing request creation and cert
 * creation into a single function. The outputted cert will be in PEM format.
 */
export async function createCertHelper({
  certKeyInput,
  certSubject,
  certType = 'standard_cert',
  expiryInDays,
  signingCertAuthorityCertPath,
  signingPrivateKey,
}: CreateCertInput): Promise<Buffer> {
  const isPrivateKeyOfPublicKeyToCertifyUnavailable =
    certKeyInput.type === 'public';

  const certKey: FileKey | InlineKey =
    isPrivateKeyOfPublicKeyToCertifyUnavailable
      ? { source: 'inline', content: THROWAWAY_PRIVATE_KEY }
      : certKeyInput.key;
  const certSigningRequest = await createCertSigningRequest({
    certKey,
    certSubject,
  });

  const certPublicKeyOverride = isPrivateKeyOfPublicKeyToCertifyUnavailable
    ? Buffer.from(certKeyInput.key.content, 'utf-8')
    : undefined;
  const cert = await createCertGivenCertSigningRequest({
    certPublicKeyOverride,
    certSigningRequest,
    certType,
    expiryInDays,
    signingCertAuthorityCertPath,
    signingPrivateKey,
  });

  return cert;
}

/**
 * Creates a cert, combining cert signing request creation and cert creation into a single
 * function. The outputted cert will be in PEM format.
 *
 * Uses a slightly roundabout control flow for permissions purposes:
 *
 * createCert() --> ../src/intermediate-scripts/create-cert --> createCertHelper()
 *
 * When using TPM keys in production, we need sudo access. Creating the intermediate create-cert
 * script allows us to grant password-less sudo access to the relevant system users for just that
 * operation, instead of having to grant password-less sudo access more globally.
 */
export async function createCert(input: CreateCertInput): Promise<Buffer> {
  const scriptPath = path.join(
    import.meta.dirname,
    '../src/intermediate-scripts/create-cert'
  );
  const scriptInput = JSON.stringify(input);
  const usingTpm = input.signingPrivateKey.source === 'tpm';
  const command = usingTpm
    ? ['sudo', scriptPath, scriptInput]
    : [scriptPath, scriptInput];
  return runCommand(command);
}

//
// Message signing functions
//

/**
 * The input to signMessage. File keys should be in PEM format.
 */
export interface SignMessageInput {
  /**
   * We use streaming APIs to process the message since the message could be large and infeasible
   * to store in memory (i.e. in a Buffer), e.g. the message might include the contents of a
   * multi-GB zip file.
   *
   * A seeming alternative would be to require a file path since the openssl command streams under
   * the hood, but many of our messages will include the contents of a file preceded by a custom
   * prefix, so there is no file path to provide (unless a temporary file is created, which too
   * would have to be done with streaming APIs).
   */
  message: Stream;
  signingPrivateKey: FileKey | TpmKey;
}

/**
 * The input to signMessage, excluding the message
 */
export type SignMessageInputExcludingMessage = Omit<
  SignMessageInput,
  'message'
>;

const SignMessageInputExcludingMessageSchema: z.ZodSchema<SignMessageInputExcludingMessage> =
  z.object({
    signingPrivateKey: z.union([FileKeySchema, TpmKeySchema]),
  });

/**
 * Parses a JSON string as a SignMessageInputExcludingMessage, throwing an error if parsing fails
 */
export function parseSignMessageInputExcludingMessage(
  value: string
): SignMessageInputExcludingMessage {
  return SignMessageInputExcludingMessageSchema.parse(JSON.parse(value));
}

/**
 * A helper for signMessage. Digitally signs data from the standard input using the specified
 * private key.
 */
export async function signMessageHelper({
  signingPrivateKey,
}: SignMessageInputExcludingMessage): Promise<Buffer> {
  // While it's possible to hash and sign with a single OpenSSL command, we separate the two
  // actions. Hashing large inputs with the TPM can be extremely slow, so in production, we hash
  // using the main processor and only sign using the TPM. We perform the hashing with OpenSSL and
  // not the Node crypto module because it's easier to make the former FIPS compliant than the
  // latter.
  const hash = await openssl(['dgst', '-sha256', '-binary'], {
    stdin: process.stdin,
  });

  const usingTpm = signingPrivateKey.source === 'tpm';
  const signature = await openssl(
    [
      'pkeyutl',
      ...(usingTpm ? ['-config', getConfigFilePath({ usingTpm })] : []),
      '-sign',
      ...opensslKeyParams('-inkey', signingPrivateKey),
    ],
    {
      // Pass the hash through standard input to avoid temporarily writing it to disk
      stdin: hash,
    }
  );

  return signature;
}

/**
 * Digitally signs a message using the specified private key.
 *
 * Uses a slightly roundabout control flow for permissions purposes:
 *
 * signMessage() --> ../src/intermediate-scripts/sign-message --> signMessageHelper()
 *
 * When using TPM keys in production, we need sudo access. Creating the intermediate sign-message
 * script allows us to grant password-less sudo access to the relevant system users for just that
 * operation, instead of having to grant password-less sudo access more globally.
 */
export async function signMessage({
  message,
  ...inputExcludingMessage
}: SignMessageInput): Promise<Buffer> {
  const scriptPath = path.join(
    import.meta.dirname,
    '../src/intermediate-scripts/sign-message'
  );
  const scriptInput = JSON.stringify(inputExcludingMessage);
  const usingTpm = inputExcludingMessage.signingPrivateKey.source === 'tpm';
  const command = usingTpm
    ? ['sudo', scriptPath, scriptInput]
    : [scriptPath, scriptInput];
  return runCommand(command, { stdin: message });
}

/**
 * Generates a 256-bit random key using OpenSSL's rand command. The key is
 * returned in hex encoding.
 */
export async function generateRandomAes256Key(): Promise<string> {
  return (await openssl(['rand', String(32)])).toString('hex');
}

const AES_BLOCK_SIZE_BYTES = 16;

function pkcs7Pad(input: Buffer): Buffer {
  assert(
    input.length < AES_BLOCK_SIZE_BYTES,
    'Input must be less than 128 bits'
  );
  const padLength = AES_BLOCK_SIZE_BYTES - input.length;
  return Buffer.concat([input, Buffer.alloc(padLength, padLength)]);
}

function pkcs7Unpad(block: Buffer): Buffer {
  assert(
    block.length === AES_BLOCK_SIZE_BYTES,
    'Expected single AES block to unpad'
  );
  // oxlint-disable-next-line @typescript-eslint/no-non-null-assertion
  const padLength = block[AES_BLOCK_SIZE_BYTES - 1]!;
  assert(
    padLength >= 1 && padLength <= AES_BLOCK_SIZE_BYTES,
    'Invalid PKCS#7 padding'
  );
  for (
    let i = AES_BLOCK_SIZE_BYTES - padLength;
    i < AES_BLOCK_SIZE_BYTES;
    i += 1
  ) {
    assert(block[i] === padLength, 'Invalid PKCS#7 padding');
  }
  return block.subarray(0, AES_BLOCK_SIZE_BYTES - padLength);
}

/**
 * Encrypts a batch of utf8-encoded input strings using AES-256-ECB with the
 * specified hex-encoded key in a single OpenSSL invocation, returning the
 * encrypted data in base64 encoding. To ensure this encryption is used
 * securely, each input must be less than 128 bits so PKCS#7 padding outputs a
 * single 128-bit block.
 */
export async function encryptAes256Batch(
  key: string,
  inputs: readonly string[]
): Promise<string[]> {
  assert(Buffer.from(key, 'hex').length === 32, 'Key must be 256 bits');
  if (inputs.length === 0) {
    return [];
  }

  const paddedBlocks = inputs.map((input) =>
    pkcs7Pad(Buffer.from(input, 'utf-8'))
  );

  const encrypted = await openssl(
    ['enc', '-aes-256-ecb', '-nopad', '-K', key],
    { stdin: Buffer.concat(paddedBlocks) }
  );
  assert(
    encrypted.length === paddedBlocks.length * AES_BLOCK_SIZE_BYTES,
    'Unexpected encrypted batch length'
  );

  const results: string[] = [];
  for (let i = 0; i < paddedBlocks.length; i += 1) {
    results.push(
      encrypted
        .subarray(i * AES_BLOCK_SIZE_BYTES, (i + 1) * AES_BLOCK_SIZE_BYTES)
        .toString('base64')
    );
  }
  return results;
}

/**
 * Decrypts a batch of base64-encoded 128-bit ciphertexts using AES-256-ECB with
 * the specified hex-encoded key in a single OpenSSL invocation, returning the
 * decrypted data as utf8-encoded strings.
 */
export async function decryptAes256Batch(
  key: string,
  inputs: readonly string[]
): Promise<string[]> {
  assert(Buffer.from(key, 'hex').length === 32, 'Key must be 256 bits');
  if (inputs.length === 0) {
    return [];
  }

  const ciphertextBlocks: Buffer[] = [];
  for (const input of inputs) {
    const inputBuffer = Buffer.from(input, 'base64');
    assert(
      inputBuffer.length === AES_BLOCK_SIZE_BYTES,
      'Input must be exactly 128 bits'
    );
    ciphertextBlocks.push(inputBuffer);
  }

  const decrypted = await openssl(
    ['enc', '-d', '-aes-256-ecb', '-nopad', '-K', key],
    { stdin: Buffer.concat(ciphertextBlocks) }
  );
  assert(
    decrypted.length === ciphertextBlocks.length * AES_BLOCK_SIZE_BYTES,
    'Unexpected decrypted batch length'
  );

  const results: string[] = [];
  for (let i = 0; i < ciphertextBlocks.length; i += 1) {
    const block = decrypted.subarray(
      i * AES_BLOCK_SIZE_BYTES,
      (i + 1) * AES_BLOCK_SIZE_BYTES
    );
    results.push(pkcs7Unpad(block).toString('utf-8'));
  }
  return results;
}
