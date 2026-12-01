import type React from 'react';
import type { ElectionId } from '@votingworks/types';
import {
  NavigationScreen,
  NavScreenLite,
} from '../components/navigation_screen.tsx';
import type { NavItem } from '../components/sidebar.tsx';
import { routerPaths } from '../router_paths.ts';

function getNavItems(electionId: ElectionId): NavItem[] {
  return [
    {
      label: 'Definition',
      routerPath: routerPaths.electionDefinitionForElection(electionId),
    },
    {
      label: 'Proof Ballots',
      routerPath: routerPaths.proofBallotsForElection(electionId),
    },
    {
      label: 'Finalize',
      routerPath: routerPaths.finalizeForElection(electionId),
    },
  ];
}

export function ElectionDefinitionNavigationScreen({
  electionId,
  title,
  children,
}: {
  electionId: ElectionId;
  title?: string;
  children: React.ReactNode;
}): JSX.Element {
  const navItems = getNavItems(electionId);

  if (!title) {
    return (
      <NavScreenLite navItems={navItems} backRouterPath={routerPaths.election}>
        {children}
      </NavScreenLite>
    );
  }
  return (
    <NavigationScreen
      title={title}
      navItems={navItems}
      backRouterPath={routerPaths.election}
    >
      {children}
    </NavigationScreen>
  );
}
