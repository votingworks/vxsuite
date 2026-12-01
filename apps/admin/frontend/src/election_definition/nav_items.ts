import type { ElectionId } from '@votingworks/types';
import type { NavItem } from '../components/sidebar.tsx';
import { routerPaths } from '../router_paths.ts';

export function getNavItems(electionId: ElectionId): NavItem[] {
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
