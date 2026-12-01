import type { Logger } from '@votingworks/logging';
import type { FileStorageClient } from '@votingworks/election-definition-backend';
import type { Auth0ClientInterface } from './auth0_client.ts';
import type { GoogleCloudSpeechSynthesizerWithDbCache } from './speech_synthesizer.ts';
import type { GoogleCloudTranslatorWithDbCache } from './translator.ts';
import type { Workspace } from './workspace.ts';

export interface AppContext {
  auth0: Auth0ClientInterface;
  fileStorageClient: FileStorageClient;
  speechSynthesizer: GoogleCloudSpeechSynthesizerWithDbCache;
  translator: GoogleCloudTranslatorWithDbCache;
  workspace: Workspace;
  logger: Logger;
}
