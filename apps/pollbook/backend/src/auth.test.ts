import { expect, test } from 'vitest';
import {
  mockLoggedOut,
  mockSystemAdministratorAuth,
  withApp,
} from '../test/app.ts';
import { getUserRole } from './auth.ts';

test('getUserRole returns the role of the logged-in user', async () => {
  await withApp(async ({ auth, workspace }) => {
    mockLoggedOut(auth);
    expect(await getUserRole(auth, workspace)).toEqual('unknown');

    mockSystemAdministratorAuth(auth);
    expect(await getUserRole(auth, workspace)).toEqual('system_administrator');
  });
});
