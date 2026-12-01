import './polyfills.ts';
import React from 'react';
import { createRoot } from 'react-dom/client';
import { DevDock } from '@votingworks/dev-dock-frontend';
import { assert } from '@votingworks/basics';
import { App } from './app.tsx';
import { focusVisible } from './util/focus_visible.tsx';

const rootElement = document.getElementById('root');
assert(rootElement);
const root = createRoot(rootElement);

root.render(
  <React.StrictMode>
    <App />
    <DevDock />
  </React.StrictMode>
);

focusVisible();
