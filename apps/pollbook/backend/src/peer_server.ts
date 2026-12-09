// @coverage-defer-file
import { buildPeerApp } from './peer_app.ts';
import { PEER_PORT } from './globals.ts';
import type { PeerAppContext } from './types.ts';

/**
 * Starts the server. Returns the port being listened on
 */
export function start(context: PeerAppContext): number {
  const app = buildPeerApp(context);

  app.listen(PEER_PORT, () => {
    // oxlint-disable-next-line no-console
    console.log(
      `VxPollBook p2p backend running at http://localhost:${PEER_PORT}/`
    );
  });
  return PEER_PORT;
}
