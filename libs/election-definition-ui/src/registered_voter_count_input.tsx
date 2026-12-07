import React, { useId } from 'react';
import { iter } from '@votingworks/basics';
import { styled } from '@votingworks/ui';
import {
  type Party,
  type PartyId,
  type RegisteredVoterCount,
  safeParseInt,
} from '@votingworks/types';

import { FieldName, InputGroup } from './layout.tsx';

const CountGrid = styled.div`
  display: grid;
  grid-template-columns: max-content 8rem;
  gap: 0.5rem 1rem;
  align-items: center;
`;

function CountRow({
  id,
  label,
  value,
  disabled,
  onChange,
}: {
  id: string;
  label: string;
  value?: number;
  disabled: boolean;
  onChange?: (inputValue: string) => void;
}): JSX.Element {
  return (
    <React.Fragment>
      <label htmlFor={id}>{label}</label>
      <input
        id={id}
        disabled={disabled}
        type="number"
        min={0}
        step={1}
        value={value ?? ''}
        onChange={(e) => onChange?.(e.target.value)}
      />
    </React.Fragment>
  );
}

function toRegisteredVoterCount(
  byParty: Record<PartyId, number>,
  nonpartisan?: number
): RegisteredVoterCount | undefined {
  if (Object.keys(byParty).length === 0 && nonpartisan === undefined) {
    return undefined;
  }
  const total = iter(Object.values(byParty)).sum() + (nonpartisan ?? 0);
  return nonpartisan === undefined
    ? { total, byParty }
    : { total, byParty, nonpartisan };
}

function handleCountInput(
  inputValue: string,
  onCount: (count?: number) => void
): void {
  if (inputValue === '') {
    onCount(undefined);
    return;
  }
  const parseResult = safeParseInt(inputValue);
  // @coverage-defer
  if (parseResult.isErr()) {
    return;
  }
  onCount(parseResult.ok());
}

export interface RegisteredVoterCountInputProps {
  value?: RegisteredVoterCount;
  onChange: (value?: RegisteredVoterCount) => void;
  parties: readonly Party[];
  breakOutByParty: boolean;
  withNonpartisan: boolean;
  disabled: boolean;
}

/**
 * Inputs for a precinct's or split's registered voter count: either a total,
 * or counts by party (and nonpartisan) with a read-only total of their sum.
 */
export function RegisteredVoterCountInput({
  value,
  onChange,
  parties,
  breakOutByParty,
  withNonpartisan,
  disabled,
}: RegisteredVoterCountInputProps): JSX.Element {
  const idPrefix = useId();

  if (!breakOutByParty) {
    return (
      <InputGroup label="Registered Voters">
        <input
          disabled={disabled}
          type="number"
          min={0}
          step={1}
          value={value?.total ?? ''}
          onChange={(e) =>
            handleCountInput(e.target.value, (total) =>
              onChange(total === undefined ? undefined : { total })
            )
          }
          style={{ width: '8rem' }}
        />
      </InputGroup>
    );
  }

  const byParty = value?.byParty ?? {};
  const nonpartisan = withNonpartisan ? value?.nonpartisan : undefined;

  function setPartyCount(partyId: PartyId, count?: number) {
    const newByParty: Record<PartyId, number> = { ...byParty };
    if (count === undefined) {
      delete newByParty[partyId];
    } else {
      newByParty[partyId] = count;
    }
    onChange(toRegisteredVoterCount(newByParty, nonpartisan));
  }

  function setNonpartisanCount(count?: number) {
    onChange(toRegisteredVoterCount(byParty, count));
  }

  return (
    <div>
      <FieldName>Registered Voters</FieldName>
      <CountGrid>
        {parties.map((party) => (
          <CountRow
            key={party.id}
            id={`${idPrefix}-${party.id}`}
            label={party.name}
            value={byParty[party.id]}
            disabled={disabled}
            onChange={(inputValue) =>
              handleCountInput(inputValue, (count) =>
                setPartyCount(party.id, count)
              )
            }
          />
        ))}
        {withNonpartisan && (
          <CountRow
            id={`${idPrefix}-nonpartisan`}
            label="Nonpartisan"
            value={nonpartisan}
            disabled={disabled}
            onChange={(inputValue) =>
              handleCountInput(inputValue, setNonpartisanCount)
            }
          />
        )}
        <CountRow
          id={`${idPrefix}-total`}
          label="Total"
          value={value?.total}
          disabled
        />
      </CountGrid>
    </div>
  );
}
