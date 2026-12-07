import { iter } from '@votingworks/basics';
import {
  type Party,
  type PartyId,
  type RegisteredVoterCount,
  safeParseInt,
} from '@votingworks/types';

import { Column, InputGroup, Row } from './layout.tsx';

const COUNT_INPUT_STYLE = { width: '8rem' } as const;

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
  disabled: boolean;
}

/**
 * Inputs for a precinct's or split's registered voter counts by party and
 * nonpartisan, with a read-only total of their sum.
 */
export function RegisteredVoterCountInput({
  value,
  onChange,
  parties,
  disabled,
}: RegisteredVoterCountInputProps): JSX.Element {
  const byParty = value?.byParty ?? {};
  const nonpartisan = value?.nonpartisan;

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
    <Column style={{ gap: '0.5rem' }}>
      <Row style={{ gap: '1rem', flexWrap: 'wrap' }}>
        {parties.map((party) => (
          <InputGroup key={party.id} label={party.name}>
            <input
              disabled={disabled}
              type="number"
              min={0}
              step={1}
              value={byParty[party.id] ?? ''}
              onChange={(e) =>
                handleCountInput(e.target.value, (count) =>
                  setPartyCount(party.id, count)
                )
              }
              style={COUNT_INPUT_STYLE}
            />
          </InputGroup>
        ))}
        <InputGroup label="Nonpartisan">
          <input
            disabled={disabled}
            type="number"
            min={0}
            step={1}
            value={nonpartisan ?? ''}
            onChange={(e) =>
              handleCountInput(e.target.value, setNonpartisanCount)
            }
            style={COUNT_INPUT_STYLE}
          />
        </InputGroup>
      </Row>
      <InputGroup label="Registered Voters">
        <input
          disabled
          type="number"
          value={value?.total ?? ''}
          style={COUNT_INPUT_STYLE}
        />
      </InputGroup>
    </Column>
  );
}
