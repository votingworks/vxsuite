import React, { useEffect, useRef, useState } from 'react';
import { useHistory } from 'react-router-dom';
import { assertDefined, iter, type Result } from '@votingworks/basics';
import { Button, Callout, Icons, styled } from '@votingworks/ui';
import type {
  ElectionInfo,
  PrecinctRegisteredVoterCounts,
  RegisteredVoterCountsUpdateError,
  StateFeaturesConfig,
} from '@votingworks/election-definition-backend';
import {
  type ElectionId,
  type ElectionRegisteredVoterCountsByParty,
  type Party,
  type Precinct,
  type PrecinctId,
  type PrecinctRegisteredVoterCountByPartyEntry,
  type RegisteredVoterCount,
  hasSplits,
  listRegisteredVoterCounts,
  safeParseInt,
} from '@votingworks/types';
import { getRegisteredVoterCountParties } from '@votingworks/utils';

import { useEditModeRoutes } from './edit_mode_routes.ts';
import { useElectionDefinitionApi } from './election_definition_context.tsx';
import {
  FormBody,
  FormErrorContainer,
  FormFixed,
  FormFooter,
} from './form_fixed.tsx';
import { FixedViewport } from './layout.tsx';

/**
 * Whether registered voter counts are entered broken out by party instead of
 * as totals.
 */
export function hasRegisteredVoterCountsByParty(
  electionInfo: Pick<ElectionInfo, 'type'>,
  features: StateFeaturesConfig
): boolean {
  return (
    electionInfo.type === 'primary' &&
    !features.DISABLE_REGISTERED_VOTER_COUNTS &&
    Boolean(features.REGISTERED_VOTER_COUNTS_BY_PARTY)
  );
}

const NONPARTISAN_COLUMN = 'nonpartisan';
const TOTAL_COLUMN = 'total';

type RowDraft = Record<string, number | undefined>;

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

function toRowDraft(
  breakOutByParty: boolean,
  columns: readonly string[],
  count?: RegisteredVoterCount
): RowDraft {
  if (!breakOutByParty) {
    return { [TOTAL_COLUMN]: count?.total };
  }
  if (!count?.byParty) {
    return {};
  }
  const { byParty, nonpartisan } = count;
  return Object.fromEntries(
    columns.map((column) => {
      const value =
        column === NONPARTISAN_COLUMN ? nonpartisan : byParty[column];
      return [column, value];
    })
  );
}

function isRowEmpty(draft: RowDraft): boolean {
  return Object.values(draft).every((value) => value === undefined);
}

function sumRow(draft: RowDraft): number {
  return iter(Object.values(draft))
    .map((value) => value ?? 0)
    .sum();
}

function toRegisteredVoterCount(
  breakOutByParty: boolean,
  parties: readonly Party[],
  withNonpartisan: boolean,
  draft: RowDraft
): RegisteredVoterCount | undefined {
  if (isRowEmpty(draft)) {
    return undefined;
  }
  if (!breakOutByParty) {
    return { total: sumRow(draft) };
  }
  const byParty = Object.fromEntries(
    parties.map((party) => [party.id, draft[party.id] ?? 0])
  );
  const total = sumRow(draft);
  return withNonpartisan
    ? { total, byParty, nonpartisan: draft[NONPARTISAN_COLUMN] ?? 0 }
    : { total, byParty };
}

export interface RegisteredVoterCountsEditorProps {
  electionId: ElectionId;
  isLocked?: boolean;
}

/**
 * Grid for entering registered voter counts for every precinct and split,
 * broken out by party where {@link hasRegisteredVoterCountsByParty} allows and
 * as totals otherwise, saved together when the user saves their edits.
 */
export function RegisteredVoterCountsEditor({
  electionId,
  isLocked,
}: RegisteredVoterCountsEditorProps): JSX.Element | null {
  const api = useElectionDefinitionApi();
  const getElectionInfoQuery = api.getElectionInfo.useQuery(electionId);
  const getStateFeaturesQuery = api.getStateFeatures.useQuery(electionId);
  const listPartiesQuery = api.listParties.useQuery(electionId);
  const listBallotStylesQuery = api.listBallotStyles.useQuery(electionId);
  const listPrecinctsQuery = api.listPrecincts.useQuery(electionId);
  const getRegisteredVoterCountsQuery =
    api.getRegisteredVoterCounts.useQuery(electionId);

  if (
    !(
      getElectionInfoQuery.isSuccess &&
      getStateFeaturesQuery.isSuccess &&
      listPartiesQuery.isSuccess &&
      listBallotStylesQuery.isSuccess &&
      listPrecinctsQuery.isSuccess &&
      getRegisteredVoterCountsQuery.isSuccess
    )
  ) {
    return null;
  }

  const electionInfo = getElectionInfoQuery.data;
  const features = getStateFeaturesQuery.data;
  const breakOutByParty = hasRegisteredVoterCountsByParty(
    electionInfo,
    features
  );
  const parties = getRegisteredVoterCountParties({
    type: electionInfo.type,
    primaryType: electionInfo.primaryType ?? undefined,
    parties: listPartiesQuery.data,
    ballotStyles: listBallotStylesQuery.data,
  });

  return (
    <RegisteredVoterCountsEditorGrid
      electionId={electionId}
      isLocked={Boolean(isLocked)}
      breakOutByParty={breakOutByParty}
      parties={parties}
      withNonpartisan={Boolean(features.NONPARTISAN_REGISTERED_VOTER_COUNT)}
      precincts={listPrecinctsQuery.data}
      savedCounts={getRegisteredVoterCountsQuery.data}
    />
  );
}

function RegisteredVoterCountsEditorGrid({
  electionId,
  ...gridProps
}: Omit<
  RegisteredVoterCountsGridProps,
  'editing' | 'onEditingChange' | 'onSave'
> & { electionId: ElectionId }): JSX.Element {
  const api = useElectionDefinitionApi();
  const history = useHistory();
  const editModeRoutes = useEditModeRoutes();
  const updateRegisteredVoterCountsMutation =
    api.updateRegisteredVoterCounts.useMutation();
  return (
    <RegisteredVoterCountsGrid
      {...gridProps}
      editing={editModeRoutes.isEditing}
      onEditingChange={(switchToEdit) =>
        history.replace(
          switchToEdit ? editModeRoutes.editUrl : editModeRoutes.viewUrl
        )
      }
      onSave={(precincts) =>
        updateRegisteredVoterCountsMutation.mutateAsync({
          electionId,
          precincts,
        })
      }
    />
  );
}

export interface RegisteredVoterCountsGridProps {
  readonly isLocked: boolean;
  readonly editing: boolean;
  readonly onEditingChange: (editing: boolean) => void;
  readonly breakOutByParty: boolean;
  readonly parties: readonly Party[];
  readonly withNonpartisan: boolean;
  readonly precincts: readonly Precinct[];
  readonly savedCounts: ElectionRegisteredVoterCountsByParty;
  readonly requireAllCounts?: boolean;
  readonly onSave: (
    precincts: PrecinctRegisteredVoterCounts[]
  ) => Promise<Result<void, RegisteredVoterCountsUpdateError>>;
}

/**
 * Grid of registered voter counts for every precinct and split, saved together
 * through `onSave` when the user saves their edits.
 */
export function RegisteredVoterCountsGrid({
  isLocked,
  editing,
  onEditingChange,
  breakOutByParty,
  parties,
  withNonpartisan,
  precincts,
  savedCounts,
  requireAllCounts,
  onSave,
}: RegisteredVoterCountsGridProps): JSX.Element {
  const [updating, setUpdating] = useState(false);
  const [error, setError] = useState<RegisteredVoterCountsUpdateError>();
  const isMountedRef = useRef(false);
  useEffect(() => {
    isMountedRef.current = true;
    return () => {
      isMountedRef.current = false;
    };
  }, []);
  const columns = breakOutByParty
    ? [
        ...parties.map((party) => party.id),
        ...(withNonpartisan ? [NONPARTISAN_COLUMN] : []),
      ]
    : [TOTAL_COLUMN];
  const columnLabels: Record<string, string> = {
    ...Object.fromEntries(parties.map((party) => [party.id, party.name])),
    [NONPARTISAN_COLUMN]: 'Nonpartisan',
    [TOTAL_COLUMN]: 'Total',
  };
  const gridColumnCount = columns.length + (breakOutByParty ? 2 : 1);
  const rows = listGridRows(precincts, savedCounts);
  const [editedDrafts, setEditedDrafts] = useState<Record<string, RowDraft>>(
    {}
  );

  function reset() {
    setEditedDrafts({});
    setError(undefined);
  }

  const disabled = isLocked || !editing || updating;

  function draftFor(row: GridRow): RowDraft {
    return (
      editedDrafts[row.key] ??
      toRowDraft(breakOutByParty, columns, row.savedCount)
    );
  }

  function setCell(row: GridRow, column: string, inputValue: string) {
    let value: number | undefined;
    if (inputValue !== '') {
      const parseResult = safeParseInt(inputValue);
      // @coverage-defer
      if (parseResult.isErr()) {
        return;
      }
      value = parseResult.ok();
    }
    const draft = draftFor(row);
    const baseDraft =
      isRowEmpty(draft) && value !== undefined
        ? Object.fromEntries(columns.map((c) => [c, 0]))
        : draft;
    setEditedDrafts({
      ...editedDrafts,
      [row.key]: { ...baseDraft, [column]: value },
    });
  }

  function rowCount(row: GridRow): RegisteredVoterCount | undefined {
    const editedDraft = editedDrafts[row.key];
    return editedDraft
      ? toRegisteredVoterCount(
          breakOutByParty,
          parties,
          withNonpartisan,
          editedDraft
        )
      : row.savedCount;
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

  async function onSubmit() {
    const editedPrecinctIds = new Set<PrecinctId>(
      rows
        .filter((row) => editedDrafts[row.key] !== undefined)
        .map((row) => row.precinct.id)
    );
    setUpdating(true);
    const result = await onSave(
      precincts
        .filter((precinct) => editedPrecinctIds.has(precinct.id))
        .map((precinct) => ({
          precinctId: precinct.id,
          registeredVoterCounts: precinctCounts(precinct),
        }))
    );
    if (!isMountedRef.current) {
      return;
    }
    setUpdating(false);
    if (result.isOk()) {
      setEditedDrafts({});
      setError(undefined);
      onEditingChange(false);
    } else {
      setError(result.err());
    }
  }

  return (
    <FixedViewport>
      <FormFixed
        editing={editing}
        onSubmit={(e) => {
          e.preventDefault();
          void onSubmit();
        }}
        onReset={(e) => {
          e.preventDefault();
          reset();
          onEditingChange(!editing);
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
                  {columns.map((column) => (
                    <th key={column}>{columnLabels[column]}</th>
                  ))}
                  {breakOutByParty && <th>Total</th>}
                </tr>
              </thead>
              <tbody>
                {precincts.map((precinct) => (
                  <React.Fragment key={precinct.id}>
                    {hasSplits(precinct) && (
                      <tr>
                        <th colSpan={gridColumnCount} scope="rowgroup">
                          {precinct.name}
                        </th>
                      </tr>
                    )}
                    {rows
                      .filter((row) => row.precinct.id === precinct.id)
                      .map((row) => {
                        const draft = draftFor(row);
                        const total = rowCount(row)?.total;
                        return (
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
                            {columns.map((column) => (
                              <td key={column}>
                                <input
                                  aria-label={`${row.name} ${columnLabels[column]}`}
                                  disabled={disabled}
                                  required={requireAllCounts}
                                  type="number"
                                  min={0}
                                  step={1}
                                  value={draft[column] ?? ''}
                                  onChange={(e) =>
                                    setCell(row, column, e.target.value)
                                  }
                                />
                              </td>
                            ))}
                            {breakOutByParty && (
                              <td data-testid={`${row.key}-total`}>
                                {total?.toLocaleString()}
                              </td>
                            )}
                          </tr>
                        );
                      })}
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
