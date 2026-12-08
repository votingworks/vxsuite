import { describe, expect, test } from 'vitest';
import type { BallotStyle, Party } from '@votingworks/types';
import { getBallotPartyLabel } from './utils.ts';

describe('getBallotPartyLabel()', () => {
  test('null for general elections', () => {
    const label = getBallotPartyLabel({
      ballotStyle: { partyId: 'ignored' },
      election: { ballotStyles: [], parties: [], type: 'general' },
    });
    expect(label).toBeNull();
  });

  test('null for explicit combined primary election', () => {
    const label = getBallotPartyLabel({
      ballotStyle: { partyId: 'ignored' },
      election: {
        ballotStyles: [],
        parties: [],
        type: 'primary',
        primaryType: 'combined',
      },
    });
    expect(label).toBeNull();
  });

  test('null for inferred combined primary election', () => {
    const label = getBallotPartyLabel({
      ballotStyle: { partyId: 'ignored' },
      election: {
        ballotStyles: [mockBallotStyle({ partyId: undefined })],
        parties: [],
        type: 'primary',
      },
    });
    expect(label).toBeNull();
  });

  test('is party short name for partisan ballot style in explicit closed primary', () => {
    const label = getBallotPartyLabel({
      ballotStyle: { partyId: 'p1' },
      election: {
        ballotStyles: [],
        parties: [mockParty({ id: 'p1', name: 'Party 1' })],
        type: 'primary',
        primaryType: 'closed',
      },
    });
    expect(label).toEqual('Party 1');
  });

  test('is party short name for partisan ballot style in inferred closed primary', () => {
    const label = getBallotPartyLabel({
      ballotStyle: { partyId: 'p1' },
      election: {
        ballotStyles: [mockBallotStyle({ partyId: 'p1' })],
        parties: [mockParty({ id: 'p1', name: 'Party 1' })],
        type: 'primary',
      },
    });
    expect(label).toEqual('Party 1');
  });

  test('throws for partisan ballot style with no matching party', () => {
    expect(() =>
      getBallotPartyLabel({
        ballotStyle: { partyId: 'p1' },
        election: {
          ballotStyles: [],
          parties: [mockParty({ id: 'p2', name: 'Party 2' })],
          type: 'primary',
          primaryType: 'closed',
        },
      })
    ).throws(/unable to find/);
  });

  test('is "Nonpartisan" for nonpartisan ballot style in explicit closed primary', () => {
    const label = getBallotPartyLabel({
      ballotStyle: { partyId: undefined },
      election: {
        ballotStyles: [],
        parties: [mockParty({ id: 'p1', name: 'Party 1' })],
        type: 'primary',
        primaryType: 'closed',
      },
    });
    expect(label).toEqual('Nonpartisan');
  });

  test('is "Nonpartisan" for nonpartisan ballot style in inferred closed primary', () => {
    const label = getBallotPartyLabel({
      ballotStyle: { partyId: undefined },
      election: {
        ballotStyles: [mockBallotStyle({ partyId: 'p1' })],
        parties: [mockParty({ id: 'p1', name: 'Party 1' })],
        type: 'primary',
      },
    });
    expect(label).toEqual('Nonpartisan');
  });
});

function mockBallotStyle(partial: Partial<BallotStyle>) {
  return partial as BallotStyle;
}

function mockParty(partial: Partial<Party>) {
  return partial as Party;
}
