import React, { useState } from 'react';
import { useHistory } from 'react-router-dom';
import { assertDefined } from '@votingworks/basics';
import { Button, Callout, Icons, styled } from '@votingworks/ui';
import {
  type ElectionId,
  type ElectionRegisteredVoterCountsByParty,
  type Precinct,
  type PrecinctId,
  type PrecinctRegisteredVoterCountByPartyEntry,
  type RegisteredVoterCount,
  hasSplits,
  listRegisteredVoterCounts,
  safeParseInt,
} from '@votingworks/types';

import { useEditModeRoutes } from './edit_mode_routes.ts';
import { useElectionDefinitionApi } from './election_definition_context.tsx';
import {
  FormBody,
  FormErrorContainer,
  FormFixed,
  FormFooter,
} from './form_fixed.tsx';
import { FixedViewport } from './layout.tsx';

interface GridRow {
  readonly key: string;
  readonly precinct: Precinct;
  readonly name: string;
  readonly isSplit: boolean;
  readonly savedCount?: RegisteredVoterCount;
}

const Grid = styled.table`
  align-self: flex-start;
  border-collapse: collapse;

  th,
  td {
    border-bottom: ${(p) => p.theme.sizes.bordersRem.hairline}rem solid
      ${(p) => p.theme.colors.outline};
    padding: 0.5rem;
    text-align: left;
    white-space: nowrap;
  }

  thead th {
    background: ${(p) => p.theme.colors.background};
    position: sticky;
    top: -1rem;
    z-index: 1;
  }

  th:first-child {
    padding-right: 2.5rem;
  }

  input {
    width: 7rem;
  }
`;

const SplitName = styled.span`
  align-items: center;
  display: flex;
  gap: 0.5rem;
  padding-left: 0.5rem;
`;

const SplitIcon = styled(Icons.SubItem)`
  color: ${(p) => p.theme.colors.onBackgroundMuted};
`;

function listGridRows(
  precincts: readonly Precinct[],
  counts: ElectionRegisteredVoterCountsByParty
): GridRow[] {
  return listRegisteredVoterCounts(precincts, counts).map(
    ({ precinctOrSplit, count }) => ({
      key: precinctOrSplit.split?.id ?? precinctOrSplit.precinct.id,
      precinct: precinctOrSplit.precinct,
      name: precinctOrSplit.split?.name ?? precinctOrSplit.precinct.name,
      isSplit: precinctOrSplit.split !== undefined,
      savedCount: count,
    })
  );
}

export interface RegisteredVoterCountsEditorProps {
  electionId: ElectionId;
  isLocked?: boolean;
}

/**
 * Grid for entering the total registered voter count of every precinct and
 * split, saved together when the user saves their edits.
 */
export function RegisteredVoterCountsEditor({
  electionId,
  isLocked,
}: RegisteredVoterCountsEditorProps): JSX.Element | null {
  const api = useElectionDefinitionApi();
  const listPrecinctsQuery = api.listPrecincts.useQuery(electionId);
  const getRegisteredVoterCountsQuery =
    api.getRegisteredVoterCounts.useQuery(electionId);

  if (
    !(listPrecinctsQuery.isSuccess && getRegisteredVoterCountsQuery.isSuccess)
  ) {
    return null;
  }

  return (
    <RegisteredVoterCountsGrid
      electionId={electionId}
      isLocked={Boolean(isLocked)}
      precincts={listPrecinctsQuery.data}
      savedCounts={getRegisteredVoterCountsQuery.data}
    />
  );
}

function RegisteredVoterCountsGrid({
  electionId,
  isLocked,
  precincts,
  savedCounts,
}: {
  electionId: ElectionId;
  isLocked: boolean;
  precincts: readonly Precinct[];
  savedCounts: ElectionRegisteredVoterCountsByParty;
}): JSX.Element {
  const api = useElectionDefinitionApi();
  const history = useHistory();
  const editModeRoutes = useEditModeRoutes();
  const editing = editModeRoutes.isEditing;
  const updateRegisteredVoterCountsMutation =
    api.updateRegisteredVoterCounts.useMutation();
  const rows = listGridRows(precincts, savedCounts);
  const [editedTotals, setEditedTotals] = useState<
    Record<string, number | undefined>
  >({});

  function reset() {
    setEditedTotals({});
    updateRegisteredVoterCountsMutation.reset();
  }

  const updating = updateRegisteredVoterCountsMutation.isLoading;
  const error = updateRegisteredVoterCountsMutation.data?.err();
  const disabled = isLocked || !editing || updating;

  function setEditing(switchToEdit: boolean) {
    history.replace(
      switchToEdit ? editModeRoutes.editUrl : editModeRoutes.viewUrl
    );
  }

  function isEdited(row: GridRow): boolean {
    return row.key in editedTotals;
  }

  function setTotal(row: GridRow, inputValue: string) {
    let value: number | undefined;
    if (inputValue !== '') {
      const parseResult = safeParseInt(inputValue);
      // @coverage-defer
      if (parseResult.isErr()) {
        return;
      }
      value = parseResult.ok();
    }
    setEditedTotals({ ...editedTotals, [row.key]: value });
  }

  function rowCount(row: GridRow): RegisteredVoterCount | undefined {
    if (!isEdited(row)) {
      return row.savedCount;
    }
    const total = editedTotals[row.key];
    return total === undefined ? undefined : { total };
  }

  function precinctCounts(
    precinct: Precinct
  ): PrecinctRegisteredVoterCountByPartyEntry | undefined {
    const precinctRows = rows.filter((row) => row.precinct.id === precinct.id);
    if (!hasSplits(precinct)) {
      return rowCount(assertDefined(precinctRows[0]));
    }
    const splitCounts = Object.fromEntries(
      precinctRows.flatMap((row) => {
        const count = rowCount(row);
        return count ? [[row.key, count]] : [];
      })
    );
    return Object.keys(splitCounts).length > 0
      ? { splits: splitCounts }
      : undefined;
  }

  function onSubmit() {
    const editedPrecinctIds = new Set<PrecinctId>(
      rows.filter(isEdited).map((row) => row.precinct.id)
    );
    updateRegisteredVoterCountsMutation.mutate(
      {
        electionId,
        precincts: precincts
          .filter((precinct) => editedPrecinctIds.has(precinct.id))
          .map((precinct) => ({
            precinctId: precinct.id,
            registeredVoterCounts: precinctCounts(precinct),
          })),
      },
      {
        onSuccess: (result) => {
          if (result.isOk()) {
            setEditedTotals({});
            setEditing(false);
          }
        },
      }
    );
  }

  return (
    <FixedViewport>
      <FormFixed
        editing={editing}
        onSubmit={(e) => {
          e.preventDefault();
          onSubmit();
        }}
        onReset={(e) => {
          e.preventDefault();
          reset();
          setEditing(!editing);
        }}
      >
        <FormBody>
          {precincts.length === 0 ? (
            <Callout icon="Info" color="neutral">
              You haven&apos;t added any precincts to this election yet.
            </Callout>
          ) : (
            <Grid>
              <thead>
                <tr>
                  <th>Precinct</th>
                  <th>Total</th>
                </tr>
              </thead>
              <tbody>
                {precincts.map((precinct) => (
                  <React.Fragment key={precinct.id}>
                    {hasSplits(precinct) && (
                      <tr>
                        <th colSpan={2} scope="rowgroup">
                          {precinct.name}
                        </th>
                      </tr>
                    )}
                    {rows
                      .filter((row) => row.precinct.id === precinct.id)
                      .map((row) => (
                        <tr key={row.key}>
                          <th scope="row">
                            {row.isSplit ? (
                              <SplitName>
                                <SplitIcon />
                                {row.name}
                              </SplitName>
                            ) : (
                              row.name
                            )}
                          </th>
                          <td>
                            <input
                              aria-label={`${row.name} Total`}
                              disabled={disabled}
                              type="number"
                              min={0}
                              step={1}
                              value={rowCount(row)?.total ?? ''}
                              onChange={(e) => setTotal(row, e.target.value)}
                            />
                          </td>
                        </tr>
                      ))}
                  </React.Fragment>
                ))}
              </tbody>
            </Grid>
          )}
        </FormBody>

        <FormErrorContainer>
          {error === 'invalid-registered-voter-count-party' && (
            <Callout icon="Danger" color="danger">
              Registered voter counts may only include parties in this election.
            </Callout>
          )}
        </FormErrorContainer>

        {!isLocked && (
          <FormFooter>
            {editing ? (
              <React.Fragment>
                <Button disabled={updating} type="reset">
                  Cancel
                </Button>
                <Button
                  type="submit"
                  variant="primary"
                  icon="Done"
                  disabled={updating}
                >
                  Save
                </Button>
              </React.Fragment>
            ) : (
              <Button
                disabled={precincts.length === 0}
                icon="Edit"
                type="reset"
                variant={precincts.length === 0 ? 'neutral' : 'primary'}
              >
                Edit Registered Voters
              </Button>
            )}
          </FormFooter>
        )}
      </FormFixed>
    </FixedViewport>
  );
}
