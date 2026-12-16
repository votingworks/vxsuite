import type React from 'react';
import type { ElectionPackageRenderingStatus } from '@votingworks/admin-backend';
import type { StateFeaturesConfig } from '@votingworks/election-definition-backend';
import type { ElectionId } from '@votingworks/types';
import {
  electionDefinitionApi,
  getElectionPackageRenderingStatus,
} from '../api.ts';
import {
  NavigationScreen,
  NavScreenLite,
} from '../components/navigation_screen.tsx';
import type { NavItem } from '../components/sidebar.tsx';
import { routerPaths } from '../router_paths.ts';

function getNavItems(
  electionId: ElectionId,
  features: StateFeaturesConfig,
  electionPackage: ElectionPackageRenderingStatus | null
): NavItem[] {
  const definitionItem: NavItem = {
    label: 'Definition',
    routerPath: routerPaths.electionDefinitionForElection(electionId),
  };
  if (electionPackage?.status === 'loaded') {
    return [definitionItem];
  }
  return [
    definitionItem,
    ...(features.BALLOT_LANGUAGE_CONFIG
      ? [
          {
            label: 'Translations',
            routerPath: routerPaths.translationsForElection(electionId),
          },
        ]
      : []),
    ...(features.AUDIO_ENABLED
      ? [
          {
            label: 'Audio',
            routerPath: routerPaths.audioForElection(electionId),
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
  noPadding,
  children,
}: {
  electionId: ElectionId;
  title?: string;
  noPadding?: boolean;
  children: React.ReactNode;
}): JSX.Element | null {
  const getStateFeaturesQuery =
    electionDefinitionApi.getStateFeatures.useQuery(electionId);
  const getElectionPackageQuery =
    getElectionPackageRenderingStatus.useQuery(electionId);

  if (!getStateFeaturesQuery.isSuccess || !getElectionPackageQuery.isSuccess) {
    return null;
  }
  const navItems = getNavItems(
    electionId,
    getStateFeaturesQuery.data,
    getElectionPackageQuery.data
  );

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
      noPadding={noPadding}
      navItems={navItems}
      backRouterPath={routerPaths.election}
    >
      {children}
    </NavigationScreen>
  );
}
