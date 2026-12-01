import type React from 'react';
import type { StateFeaturesConfig } from '@votingworks/election-definition-backend';
import type { ElectionId } from '@votingworks/types';
import { electionDefinitionApi } from '../api.ts';
import {
  NavigationScreen,
  NavScreenLite,
} from '../components/navigation_screen.tsx';
import type { NavItem } from '../components/sidebar.tsx';
import { routerPaths } from '../router_paths.ts';

function getNavItems(
  electionId: ElectionId,
  features: StateFeaturesConfig
): NavItem[] {
  return [
    {
      label: 'Definition',
      routerPath: routerPaths.electionDefinitionForElection(electionId),
    },
    ...(features.BALLOT_LANGUAGE_CONFIG
      ? [
          {
            label: 'Translations',
            routerPath: routerPaths.translationsForElection(electionId),
          },
        ]
      : []),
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
}): JSX.Element | null {
  const getStateFeaturesQuery =
    electionDefinitionApi.getStateFeatures.useQuery(electionId);

  if (!getStateFeaturesQuery.isSuccess) {
    return null;
  }
  const navItems = getNavItems(electionId, getStateFeaturesQuery.data);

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
