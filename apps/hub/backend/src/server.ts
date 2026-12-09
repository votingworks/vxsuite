import { buildApp } from './app.ts';
import type { AppContext } from './context.ts';
import { PORT } from './globals.ts';
import { QaConfig } from './qa_config.ts';

/**
 * Starts the server.
 */
// @coverage-exclude
export function start(context: AppContext): void {
  const app = buildApp(context);

  app.listen(PORT, () => {
    // oxlint-disable-next-line no-console
    console.log(`VxHub backend running at http://localhost:${PORT}/`);
    // oxlint-disable-next-line no-console
    console.log(QaConfig.fromEnv()?.summary() ?? 'Automated QA: disabled');
  });
}
