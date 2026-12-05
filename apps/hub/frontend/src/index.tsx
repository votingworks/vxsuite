import * as Sentry from '@sentry/browser';
import React from 'react';
import { createRoot } from 'react-dom/client';
import { assert, isArray, isPlainObject, isString } from '@votingworks/basics';
import { tiptapErrorContextBox } from '@votingworks/election-definition-ui';
import { App } from './app.tsx';

function isTiptapError(event: Sentry.ErrorEvent): boolean {
  const extraArgs = event.extra?.['arguments'];
  if (!isArray(extraArgs)) return false;
  if (!isPlainObject(extraArgs[0])) return false;
  // oxlint-disable-next-line prefer-destructuring
  const currentTarget = extraArgs[0]['currentTarget'];
  if (!isString(currentTarget)) return false;
  return currentTarget.includes('tiptap');
}

if (process.env.NODE_ENV === 'production') {
  /* oxlint-disable no-underscore-dangle */
  const envVars = window as unknown as {
    _vxhub_sentry_dsn: string;
    _vxhub_deploy_env: string;
  };
  Sentry.init({
    dsn: envVars._vxhub_sentry_dsn,
    environment: envVars._vxhub_deploy_env,
    integrations: [Sentry.browserTracingIntegration()],
    tracesSampleRate: 0.2,
    beforeSend(event) {
      if (event.extra && isTiptapError(event)) {
        // oxlint-disable-next-line no-param-reassign
        event.extra['lastPasteClipboardContent'] =
          tiptapErrorContextBox.lastPasteClipboardContent;
        // oxlint-disable-next-line no-param-reassign
        event.extra['lastDragAndDropContent'] =
          tiptapErrorContextBox.lastDragAndDropContent;
      }
      return event;
    },
  });
}

const rootElement = document.getElementById('root');
assert(rootElement);
const root = createRoot(rootElement);

root.render(
  <React.StrictMode>
    <App />
  </React.StrictMode>
);
