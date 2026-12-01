import React, { useState } from 'react';
import styled from 'styled-components';
import { assert, assertDefined } from '@votingworks/basics';
import type { Contest, District, ElectionId } from '@votingworks/types';
import { Button, Modal } from '@votingworks/ui';

import { useElectionDefinitionApi } from './election_definition_context.tsx';
import { Column, Row } from './layout.tsx';
import { useReorderAnimation } from './use_reorder_animation.ts';
import { reorderElement } from './utils.ts';

function serializeContestIds(contests: readonly Contest[]): string {
  return contests
    .map((c) => c.id)
    .sort()
    .join(',');
}

export function reorderContestsByDistrict(
  contests: readonly Contest[],
  districtOrder: District[]
): readonly Contest[] {
  const candidateContests = contests.filter((c) => c.type === 'candidate');
  const yesNoContests = contests.filter((c) => c.type === 'yesno');
  assert(candidateContests.length + yesNoContests.length === contests.length);

  const districtIds = districtOrder.map((d) => d.id);
  const reorderedCandidateContests = districtIds.flatMap((districtId) =>
    candidateContests.filter((c) => c.districtId === districtId)
  );
  const reorderedYesNoContests = districtIds.flatMap((districtId) =>
    yesNoContests.filter((c) => c.districtId === districtId)
  );
  const reorderedContests = [
    ...reorderedCandidateContests,
    ...reorderedYesNoContests,
  ];

  // Safeguard to make sure that we aren't accidentally losing contests
  assert(
    serializeContestIds(reorderedContests) === serializeContestIds(contests)
  );

  return reorderedContests;
}

const DistrictRow = styled(Row)`
  align-items: center;
  border-bottom: ${(p) => p.theme.sizes.bordersRem.hairline}rem solid
    ${(p) => p.theme.colors.outline};
  gap: 0.5rem;
  padding: 0.5rem 0;
`;

function DistrictOrderList({
  districts,
  onChange,
}: {
  districts: District[];
  onChange: (districts: District[]) => void;
}): React.ReactNode {
  const listRef = useReorderAnimation(districts.map((d) => d.id));

  return (
    <Column ref={listRef}>
      {districts.map((district, index) => (
        <DistrictRow key={district.id}>
          <span style={{ flexGrow: 1 }}>{district.name}</span>
          <Button
            aria-label={`Move Up: ${district.name}`}
            disabled={index === 0}
            icon="ChevronUp"
            onPress={() =>
              onChange(reorderElement(districts, index, index - 1))
            }
          />
          <Button
            aria-label={`Move Down: ${district.name}`}
            disabled={index === districts.length - 1}
            icon="ChevronDown"
            onPress={() =>
              onChange(reorderElement(districts, index, index + 1))
            }
          />
        </DistrictRow>
      ))}
    </Column>
  );
}

function ReorderContestsByDistrictModal({
  contests,
  districts,
  isSaving,
  onClose,
  onSave,
}: {
  contests: readonly Contest[];
  districts: readonly District[];
  isSaving: boolean;
  onClose: () => void;
  onSave: (reordered: readonly Contest[]) => void;
}): React.ReactNode {
  const [orderedDistricts, setOrderedDistricts] = useState<District[]>(() => {
    // Initialize district order based on the order of appearance in contests
    const seenDistrictIds = new Set<string>();
    const districtsOrderedByAppearanceInContests: District[] = [];
    for (const contest of contests) {
      if (!seenDistrictIds.has(contest.districtId)) {
        seenDistrictIds.add(contest.districtId);
        const district = assertDefined(
          districts.find((d) => d.id === contest.districtId)
        );
        districtsOrderedByAppearanceInContests.push(district);
      }
    }
    return districtsOrderedByAppearanceInContests;
  });
  return (
    <Modal
      title="Reorder Contests by District"
      content={
        <DistrictOrderList
          districts={orderedDistricts}
          onChange={setOrderedDistricts}
        />
      }
      actions={
        <React.Fragment>
          <Button
            disabled={isSaving}
            icon="Done"
            onPress={() =>
              onSave(reorderContestsByDistrict(contests, orderedDistricts))
            }
            variant="primary"
          >
            Save
          </Button>
          <Button onPress={onClose}>Cancel</Button>
        </React.Fragment>
      }
      onOverlayClick={onClose}
    />
  );
}

export function ReorderContestsByDistrictButton({
  electionId,
  isLocked,
}: {
  electionId: ElectionId;
  isLocked?: boolean;
}): JSX.Element | null {
  const api = useElectionDefinitionApi();
  const getElectionInfoQuery = api.getElectionInfo.useQuery(electionId);
  const listContestsQuery = api.listContests.useQuery(electionId);
  const listDistrictsQuery = api.listDistricts.useQuery(electionId);
  const reorderContestsMutation = api.reorderContests.useMutation();

  const [showDistrictReorderModal, setShowDistrictReorderModal] =
    useState(false);

  if (
    !getElectionInfoQuery.isSuccess ||
    !listContestsQuery.isSuccess ||
    !listDistrictsQuery.isSuccess
  ) {
    return null;
  }

  const electionInfo = getElectionInfoQuery.data;
  const contests = listContestsQuery.data;
  const districts = listDistrictsQuery.data;

  return (
    <React.Fragment>
      <Button
        disabled={
          !!isLocked ||
          Boolean(electionInfo.externalSource) ||
          contests.length === 0
        }
        icon="Sort"
        onPress={() => setShowDistrictReorderModal(true)}
      >
        Reorder Contests by District
      </Button>
      {showDistrictReorderModal && (
        <ReorderContestsByDistrictModal
          contests={contests}
          districts={districts}
          isSaving={reorderContestsMutation.isLoading}
          onClose={() => setShowDistrictReorderModal(false)}
          onSave={(reorderedContests) => {
            reorderContestsMutation.mutate(
              {
                electionId,
                contestIds: reorderedContests.map((c) => c.id),
              },
              {
                onSuccess: () => setShowDistrictReorderModal(false),
              }
            );
          }}
        />
      )}
    </React.Fragment>
  );
}
