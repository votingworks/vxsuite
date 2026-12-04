import { describe, expect, test } from 'vitest';
import ReactDomServer from 'react-dom/server';
import { Buffer } from 'node:buffer';
import {
  electionCombinedBallotPrimaryFixtures,
  electionGeneralFixtures,
  electionTwoPartyPrimaryFixtures,
} from '@votingworks/fixtures';
import { assert, assertDefined, find } from '@votingworks/basics';
import type { BallotStyle, Election, Precinct } from '@votingworks/types';
import {
  FooterMetadata,
  primaryBallotSubtitle,
  SvgImage,
} from './ballot_components.tsx';

const SVG = '<svg xmlns="http://www.w3.org/2000/svg"/>';
const BOX = { height: '5rem', width: '5rem' } as const;

test('SvgImage renders the image inside a box of the given size', () => {
  expect(
    ReactDomServer.renderToString(<SvgImage svg={SVG} style={BOX} />)
  ).toEqual(
    `<img src="data:image/svg+xml;base64,${Buffer.from(SVG).toString('base64')}" ` +
      'style="object-fit:contain;object-position:left top;height:5rem;width:5rem"/>'
  );
});

test('SvgImage renders only the box when the image is empty', () => {
  expect(
    ReactDomServer.renderToString(<SvgImage svg="" style={BOX} />)
  ).toEqual('<div style="height:5rem;width:5rem"></div>');
});

describe('primaryBallotSubtitle', () => {
  function render(election: Election, ballotStyle: BallotStyle) {
    return ReactDomServer.renderToString(
      primaryBallotSubtitle({ ballotStyle, election })
    );
  }

  test('is empty for general election ballot', () => {
    const fixtures = electionGeneralFixtures;
    const election = fixtures.readElection();

    expect(render(election, anyBallotStyle(election))).toEqual('');
  });

  test('is empty for combined primary election ballot', () => {
    const fixtures = electionCombinedBallotPrimaryFixtures;
    const election = fixtures.readElection();

    expect(render(election, anyBallotStyle(election))).toEqual('');
  });

  test('is party full name for closed primary election partisan ballot', () => {
    const fixtures = electionTwoPartyPrimaryFixtures;
    const election = fixtures.readElection();
    const ballotStyle = anyBallotStyle(election);
    const party = find(election.parties, (p) => p.id === ballotStyle.partyId);

    const output = render(election, ballotStyle);
    expect(output).toContain(party.fullName);
    expect(output).not.toMatch(/nonpartisan/i);
  });

  test('is "Nonpartisan Contests" for closed primary election nonpartisan ballot', () => {
    const fixtures = electionTwoPartyPrimaryFixtures;
    const baseElection = fixtures.readElection();

    const ballotStyle: BallotStyle = {
      ...anyBallotStyle(baseElection),
      partyId: undefined,
    };

    const election: Election = {
      ...baseElection,
      ballotStyles: [ballotStyle],
      primaryType: 'closed',
    };

    const output = render(election, ballotStyle);
    expect(output).toContain('Nonpartisan Contests');
  });
});

describe('FooterMetadata', () => {
  function render(election: Election, bs: BallotStyle, precinct: Precinct) {
    return ReactDomServer.renderToString(
      <FooterMetadata
        ballotStyle={bs}
        election={election}
        precinctId={precinct.id}
      />
    );
  }

  test('omits nonpartisan label for general election ballot', () => {
    const fixtures = electionGeneralFixtures;
    const election = fixtures.readElection();
    const ballotStyle = anyBallotStyle(election);
    const precinct = anyPrecinct(election, ballotStyle);

    assert(ballotStyle.partyId === undefined);

    const output = render(election, ballotStyle, precinct);
    expect(output).toContain(precinct.name);
    expect(output).not.toMatch(/nonpartisan/i);
  });

  test('omits nonpartisan label for combined primary election ballot', () => {
    const fixtures = electionCombinedBallotPrimaryFixtures;
    const election = fixtures.readElection();
    const ballotStyle = anyBallotStyle(election);
    const precinct = anyPrecinct(election, ballotStyle);

    assert(ballotStyle.partyId === undefined);

    const output = render(election, ballotStyle, precinct);
    expect(output).toContain(precinct.name);
    expect(output).not.toMatch(/nonpartisan/i);
  });

  test('contains party full name for closed primary election partisan ballot', () => {
    const fixtures = electionTwoPartyPrimaryFixtures;
    const election = fixtures.readElection();
    const ballotStyle = anyBallotStyle(election);
    const precinct = anyPrecinct(election, ballotStyle);
    const party = find(election.parties, (p) => p.id === ballotStyle.partyId);

    const output = render(election, ballotStyle, precinct);
    expect(output).toContain(precinct.name);
    expect(output).toContain(party.name);
  });

  test('contains "Nonpartisan" label for closed primary election nonpartisan ballot', () => {
    const fixtures = electionTwoPartyPrimaryFixtures;
    const baseElection = fixtures.readElection();

    const ballotStyle: BallotStyle = {
      ...anyBallotStyle(baseElection),
      partyId: undefined,
    };

    const election: Election = {
      ...baseElection,
      ballotStyles: [ballotStyle],
      primaryType: 'closed',
    };

    const precinct = anyPrecinct(election, ballotStyle);

    const output = render(election, ballotStyle, precinct);
    expect(output).toContain(precinct.name);
    expect(output).toContain('Nonpartisan');
  });
});

function anyBallotStyle(election: Election) {
  return assertDefined(election.ballotStyles[0]);
}

function anyPrecinct(election: Election, bs: BallotStyle) {
  return find(election.precincts, (p) => p.id === bs.precincts[0]);
}
