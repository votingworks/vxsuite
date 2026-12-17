import React, { useState } from 'react';
import { useHistory } from 'react-router-dom';

import {
  Button,
  Callout,
  P,
  Card,
  CheckboxGroup,
  Modal,
} from '@votingworks/ui';
import {
  type ElectionId,
  type District,
  ElectionStringKey,
  hasSplits,
  type Precinct,
  type PrecinctSplit,
} from '@votingworks/types';

import { assert, assertDefined, throwIllegalValue } from '@votingworks/basics';
import { generateId } from '@votingworks/utils';

import { InputWithAudio } from './ballot_audio/input_with_audio.tsx';
import { useElectionDefinitionApi } from './election_definition_context.tsx';
import {
  FormBody,
  FormErrorContainer,
  FormFixed,
  FormFooter,
  FormTitle,
} from './form_fixed.tsx';
import { Column, FieldName, InputGroup, Row } from './layout.tsx';
import type {
  ListDetailAudioParams,
  ListDetailRoutes,
} from './list_detail_routes.ts';
import { SealImageInput } from './seal_image_input.tsx';
import { SignatureImageInput } from './signature_image_input.tsx';
import { replaceAtIndex } from './utils.ts';

function createBlankPrecinct(): Precinct {
  return {
    name: '',
    id: generateId(),
    districtIds: [],
  };
}

export interface PrecinctFormProps {
  audioUrl?: (params: ListDetailAudioParams) => string;
  editing: boolean;
  electionId: ElectionId;
  isLocked?: boolean;
  precinctRoutes: ListDetailRoutes;
  savedPrecinct?: Precinct;
  title: React.ReactNode;
}

export function PrecinctForm(props: PrecinctFormProps): JSX.Element | null {
  const {
    audioUrl,
    editing,
    electionId,
    isLocked,
    precinctRoutes,
    savedPrecinct,
    title,
  } = props;

  const api = useElectionDefinitionApi();
  const getStateFeaturesQuery = api.getStateFeatures.useQuery(electionId);
  const listDistrictsQuery = api.listDistricts.useQuery(electionId);
  const getElectionInfoQuery = api.getElectionInfo.useQuery(electionId);

  const [precinct, setPrecinct] = useState<Precinct>(
    savedPrecinct ??
      // To make mocked IDs predictable in tests, we pass a function here
      // so it will only be called on initial render.
      createBlankPrecinct
  );

  const createPrecinctMutation = api.createPrecinct.useMutation();
  const updatePrecinctMutation = api.updatePrecinct.useMutation();
  const deletePrecinctMutation = api.deletePrecinct.useMutation();

  const history = useHistory();
  const [isConfirmingDelete, setIsConfirmingDelete] = useState(false);

  if (
    !(
      getStateFeaturesQuery.isSuccess &&
      listDistrictsQuery.isSuccess &&
      getElectionInfoQuery.isSuccess
    )
  ) {
    return null;
  }

  const features = getStateFeaturesQuery.data;
  const districts = listDistrictsQuery.data;
  const hasExternalSource = Boolean(getElectionInfoQuery.data.externalSource);

  function goBackToPrecinctsList() {
    history.push(precinctRoutes.rootUrl);
  }

  function setIsEditing(switchToEdit: boolean) {
    if (!savedPrecinct) return history.replace(precinctRoutes.rootUrl);

    history.replace(
      switchToEdit
        ? precinctRoutes.editUrl(savedPrecinct.id)
        : precinctRoutes.viewUrl(savedPrecinct.id)
    );
  }

  function onSubmit() {
    if (savedPrecinct) {
      updatePrecinctMutation.mutate(
        { electionId, updatedPrecinct: precinct },
        {
          onSuccess: (result) => {
            if (result.isErr()) return;
            setIsEditing(false);
          },
        }
      );
    } else {
      createPrecinctMutation.mutate(
        { electionId, newPrecinct: precinct },
        {
          onSuccess: (result) => {
            if (result.isErr()) return;
            history.replace(precinctRoutes.viewUrl(precinct.id));
          },
        }
      );
    }
  }

  function setSplits(splits: PrecinctSplit[]) {
    assert(precinct);
    setPrecinct({
      id: precinct.id,
      name: precinct.name,
      splits,
    });
  }

  function setSplit(index: number, split: PrecinctSplit) {
    assert(precinct && hasSplits(precinct));
    setSplits(replaceAtIndex(precinct.splits, index, split));
  }

  function onAddSplitPress() {
    assert(precinct);
    if (hasSplits(precinct)) {
      setSplits([
        ...precinct.splits,
        {
          id: generateId(),
          name: '',
          districtIds: [],
        },
      ]);
    } else {
      setSplits([
        {
          id: generateId(),
          name: '',
          districtIds: precinct.districtIds,
        },
        {
          id: generateId(),
          name: '',
          districtIds: [],
        },
      ]);
    }

    // If adding to an existing precinct in view mode, switch to edit mode:
    if (savedPrecinct) setIsEditing(true);
  }

  function onRemoveSplitPress(index: number) {
    assert(precinct && hasSplits(precinct));
    const { splits, ...rest } = precinct;
    const newSplits = splits.filter((_, i) => i !== index);
    if (newSplits.length > 1) {
      setPrecinct({
        ...rest,
        splits: newSplits,
      });
    } else {
      setPrecinct({
        ...rest,
        // oxlint-disable-next-line @typescript-eslint/no-non-null-assertion
        districtIds: newSplits[0]!.districtIds,
      });
    }
  }

  function onDelete() {
    deletePrecinctMutation.mutate(
      { electionId, precinctId: assertDefined(savedPrecinct).id },
      { onSuccess: goBackToPrecinctsList }
    );
  }

  const noDistrictsCallout = (
    <Callout icon="Warning" color="warning">
      No districts yet.
    </Callout>
  );

  const someMutationIsLoading =
    createPrecinctMutation.isLoading ||
    updatePrecinctMutation.isLoading ||
    deletePrecinctMutation.isLoading;

  const errorMessage = (() => {
    if (
      createPrecinctMutation.data?.isErr() ||
      updatePrecinctMutation.data?.isErr()
    ) {
      const error = assertDefined(
        createPrecinctMutation.data?.err() || updatePrecinctMutation.data?.err()
      );
      switch (error) {
        case 'duplicate-precinct-name':
          return (
            <Callout icon="Danger" color="danger">
              There is already a precinct with the same name.
            </Callout>
          );
        case 'duplicate-split-name':
          return (
            <Callout icon="Danger" color="danger">
              Precinct splits must have different names.
            </Callout>
          );
        case 'duplicate-split-districts':
          return (
            <Callout icon="Danger" color="danger">
              Each precinct split must have a different set of districts.
            </Callout>
          );
        default: {
          throwIllegalValue(error);
        }
      }
    }
  })();

  const disabled = !editing || someMutationIsLoading;

  return (
    <FormFixed
      editing={editing}
      onSubmit={(e) => {
        e.preventDefault();
        onSubmit();
      }}
      onReset={(e) => {
        e.preventDefault();
        setPrecinct(savedPrecinct || createBlankPrecinct);
        setIsEditing(!editing);
      }}
    >
      <FormBody>
        <FormTitle>{title}</FormTitle>
        <InputGroup label="Name">
          <InputWithAudio
            audioScreenUrl={audioUrl?.({
              id: precinct.id,
              stringKey: ElectionStringKey.PRECINCT_NAME,
              subkey: precinct.id,
            })}
            disabled={disabled}
            editing={editing}
            type="text"
            value={precinct.name}
            onChange={(e) => setPrecinct({ ...precinct, name: e.target.value })}
            onBlur={(e) =>
              setPrecinct({ ...precinct, name: e.target.value.trim() })
            }
            autoComplete="off"
            required
            style={{ maxWidth: '18rem' }}
          />
        </InputGroup>
        <div>
          {hasSplits(precinct) && <FieldName>Splits</FieldName>}
          <Row style={{ gap: '1rem', flexWrap: 'wrap' }}>
            {hasSplits(precinct) ? (
              <React.Fragment>
                {precinct.splits.map((split, index) => (
                  <Card key={split.id}>
                    <Column style={{ gap: '1rem', height: '100%' }}>
                      <InputGroup label="Name">
                        <InputWithAudio
                          audioScreenUrl={audioUrl?.({
                            id: precinct.id,
                            stringKey: ElectionStringKey.PRECINCT_SPLIT_NAME,
                            subkey: split.id,
                          })}
                          disabled={disabled}
                          editing={editing}
                          type="text"
                          value={split.name}
                          onChange={(e) =>
                            setSplit(index, { ...split, name: e.target.value })
                          }
                          onBlur={(e) =>
                            setSplit(index, {
                              ...split,
                              name: e.target.value.trim(),
                            })
                          }
                          autoComplete="off"
                          required
                        />
                      </InputGroup>

                      <DistrictList
                        disabled={disabled || hasExternalSource}
                        districts={districts}
                        editing={editing && !hasExternalSource}
                        noDistrictsCallout={noDistrictsCallout}
                        value={[...split.districtIds]}
                        onChange={(districtIds) =>
                          setSplit(index, {
                            ...split,
                            districtIds,
                          })
                        }
                      />

                      {features.PRECINCT_SPLIT_ELECTION_TITLE_OVERRIDE && (
                        <InputGroup label="Election Title Override">
                          <input
                            disabled={disabled}
                            type="text"
                            value={split.electionTitleOverride ?? ''}
                            onChange={(e) =>
                              setSplit(index, {
                                ...split,
                                electionTitleOverride: e.target.value,
                              })
                            }
                          />
                        </InputGroup>
                      )}

                      {features.PRECINCT_SPLIT_ELECTION_SEAL_OVERRIDE && (
                        <div>
                          <FieldName>Election Seal Override</FieldName>
                          <SealImageInput
                            disabled={disabled}
                            value={split.electionSealOverride}
                            onChange={(value) =>
                              setSplit(index, {
                                ...split,
                                electionSealOverride: value,
                              })
                            }
                          />
                        </div>
                      )}

                      {features.PRECINCT_SPLIT_CLERK_SIGNATURE_IMAGE_OVERRIDE && (
                        <div>
                          <FieldName>Signature Image Override</FieldName>
                          <SignatureImageInput
                            disabled={disabled}
                            value={split.clerkSignatureImage}
                            onChange={(value) =>
                              setSplit(index, {
                                ...split,
                                clerkSignatureImage: value,
                              })
                            }
                          />
                        </div>
                      )}

                      {features.PRECINCT_SPLIT_CLERK_SIGNATURE_CAPTION_OVERRIDE && (
                        <InputGroup label="Signature Caption Override">
                          <input
                            disabled={disabled}
                            type="text"
                            value={split.clerkSignatureCaption ?? ''}
                            onChange={(e) =>
                              setSplit(index, {
                                ...split,
                                clerkSignatureCaption: e.target.value,
                              })
                            }
                          />
                        </InputGroup>
                      )}
                      {editing && !hasExternalSource && (
                        <Button
                          style={{ marginTop: 'auto' }}
                          onPress={onRemoveSplitPress}
                          value={index}
                        >
                          Remove Split
                        </Button>
                      )}
                    </Column>
                  </Card>
                ))}
                {!isLocked && !hasExternalSource && (
                  <div>
                    <Button icon="Add" onPress={onAddSplitPress}>
                      Add Split
                    </Button>
                  </div>
                )}
              </React.Fragment>
            ) : (
              <Column style={{ gap: '1rem' }}>
                <Row style={{ gap: '1rem' }}>
                  <div style={{ minWidth: '12rem' }}>
                    <FieldName>Districts</FieldName>
                    <DistrictList
                      disabled={disabled || hasExternalSource}
                      districts={districts}
                      editing={editing && !hasExternalSource}
                      noDistrictsCallout={noDistrictsCallout}
                      onChange={(districtIds) =>
                        setPrecinct({
                          ...precinct,
                          districtIds,
                        })
                      }
                      value={[...precinct.districtIds]}
                    />
                  </div>
                  {!isLocked && !hasExternalSource && (
                    <div style={{ marginTop: '1.5rem' }}>
                      <Button icon="Add" onPress={onAddSplitPress}>
                        Add Split
                      </Button>
                    </div>
                  )}
                </Row>
              </Column>
            )}
          </Row>
        </div>
      </FormBody>

      <FormErrorContainer>{errorMessage}</FormErrorContainer>

      {!isLocked && (
        <FormFooter style={{ justifyContent: 'space-between' }}>
          <PrimaryFormActions disabled={disabled} editing={editing} />

          {savedPrecinct && !hasExternalSource && (
            <Button
              variant="danger"
              fill="outlined"
              icon="Delete"
              onPress={setIsConfirmingDelete}
              disabled={someMutationIsLoading}
              // oxlint-disable-next-line react/jsx-boolean-value
              value={true}
            >
              Delete Precinct
            </Button>
          )}
        </FormFooter>
      )}

      {savedPrecinct && isConfirmingDelete && (
        <Modal
          title="Delete Precinct"
          content={
            <div>
              <P>
                Are you sure you want to delete this precinct? This action
                cannot be undone.
              </P>
            </div>
          }
          actions={
            <React.Fragment>
              <Button
                variant="danger"
                onPress={onDelete}
                autoFocus
                disabled={someMutationIsLoading}
              >
                Delete Precinct
              </Button>
              <Button onPress={() => setIsConfirmingDelete(false)}>
                Cancel
              </Button>
            </React.Fragment>
          }
          onOverlayClick={
            // @coverage-exclude
            () => setIsConfirmingDelete(false)
          }
        />
      )}
    </FormFixed>
  );
}

function DistrictList(props: {
  disabled?: boolean;
  districts: readonly District[];
  editing?: boolean;
  noDistrictsCallout?: React.ReactNode;
  onChange: (districtIds: string[]) => void;
  value: string[];
}) {
  const { disabled, districts, editing, noDistrictsCallout, onChange, value } =
    props;

  const filteredDistricts = editing
    ? districts
    : districts.filter((d) => value.includes(d.id));

  return (
    <CheckboxGroup
      disabled={disabled}
      label="Districts"
      hideLabel
      noOptionsMessage={noDistrictsCallout}
      options={filteredDistricts.map((district) => ({
        value: district.id,
        label: district.name,
      }))}
      value={value}
      onChange={onChange}
    />
  );
}

function PrimaryFormActions(props: { disabled?: boolean; editing?: boolean }) {
  const { disabled, editing } = props;

  if (!editing) {
    return (
      <Button icon="Edit" type="reset" variant="primary">
        Edit
      </Button>
    );
  }

  return (
    <Row style={{ flexWrap: 'wrap-reverse', gap: '0.5rem' }}>
      <Button disabled={disabled} type="reset">
        Cancel
      </Button>
      <Button type="submit" variant="primary" icon="Done" disabled={disabled}>
        Save
      </Button>
    </Row>
  );
}
