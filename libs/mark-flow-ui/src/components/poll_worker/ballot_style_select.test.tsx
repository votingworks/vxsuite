import { describe, expect, test, vi } from 'vitest';
import {
  electionCombinedBallotPrimaryFixtures,
  electionPrimaryPrecinctSplitsFixtures,
  readElectionGeneralDefinition,
} from '@votingworks/fixtures';
import {
  hasSplits,
  type BallotStyle,
  type Election,
  type Precinct,
  type PrecinctOrSplit,
} from '@votingworks/types';

import { userEvent } from '@testing-library/user-event';

import { assert } from '@votingworks/basics';
import { render, screen } from '../../../test/react_testing_library.tsx';
import {
  BallotStyleSelect,
  type BallotStyleSelectProps,
} from './ballot_style_select.tsx';

describe('general election', () => {
  const electionGeneralDefinition = readElectionGeneralDefinition();
  const { election } = electionGeneralDefinition;

  test('single precinct configuration', async () => {
    const precinct = election.precincts[0]!;
    const ballotStyle = election.ballotStyles[0]!;
    const onSelect = vi.fn();

    renderSelect({
      election,
      onSelect,
      configuredPrecinctsAndSplits: toPrecinctsOrSplitList([precinct]),
    });

    await userEvent.click(screen.getButton(precinct.name));
    expect(onSelect).toHaveBeenCalledOnce();
    expect(onSelect).toHaveBeenCalledWith(precinct.id, ballotStyle.id);
  });

  test('highlights the selected precinct button', () => {
    const precinct = election.precincts[0]!;
    const ballotStyle = election.ballotStyles[0]!;

    renderSelect({
      election,
      onSelect: vi.fn(),
      configuredPrecinctsAndSplits: toPrecinctsOrSplitList([precinct]),
      selectedBallotStyleId: ballotStyle.id,
    });

    expect(screen.getButton(precinct.name)).toHaveAttribute(
      'data-variant',
      'primary'
    );
  });

  test('single precinct configuration with splits', async () => {
    const precinct = election.precincts[1]!;
    assert(hasSplits(precinct));
    const [ballotStyle1, ballotStyle2] = election.ballotStyles;
    const onSelect = vi.fn();

    renderSelect({
      election,
      onSelect,
      configuredPrecinctsAndSplits: toPrecinctsOrSplitList([precinct]),
    });

    await userEvent.click(screen.getByText('Select ballot style…'));
    await userEvent.click(screen.getByText(precinct.splits[0]!.name));
    expect(onSelect).toHaveBeenCalledOnce();
    expect(onSelect).toHaveBeenLastCalledWith(precinct.id, ballotStyle2!.id);

    onSelect.mockClear();

    await userEvent.click(screen.getByText(precinct.splits[0]!.name));
    await userEvent.click(screen.getByText(precinct.splits[1]!.name));
    expect(onSelect).toHaveBeenCalledOnce();
    expect(onSelect).toHaveBeenLastCalledWith(precinct.id, ballotStyle1!.id);
  });

  test('multiple precincts/splits', async () => {
    const [p1, p2] = election.precincts;
    assert(hasSplits(p2!));
    const [ballotStyle1, ballotStyle2] = election.ballotStyles;
    const onSelect = vi.fn();

    renderSelect({
      election,
      onSelect,
      configuredPrecinctsAndSplits: toPrecinctsOrSplitList([p1!, p2]),
    });

    await userEvent.click(screen.getByText('Select ballot style…'));
    await userEvent.click(screen.getByText(p1!.name));
    expect(onSelect).toHaveBeenCalledOnce();
    expect(onSelect).toHaveBeenLastCalledWith(p1!.id, ballotStyle1!.id);

    onSelect.mockClear();

    await userEvent.click(screen.getByText(p1!.name));
    await userEvent.click(screen.getByText(p2.splits[0]!.name));
    expect(onSelect).toHaveBeenCalledOnce();
    expect(onSelect).toHaveBeenLastCalledWith(p2.id, ballotStyle2!.id);

    onSelect.mockClear();

    await userEvent.click(screen.getByText(p2.splits[0]!.name));
    await userEvent.click(screen.getByText(p2.splits[1]!.name));
    expect(onSelect).toHaveBeenCalledOnce();
    expect(onSelect).toHaveBeenLastCalledWith(p2.id, ballotStyle1!.id);
  });

  test('shows the selected precinct or split', () => {
    const [p1, p2] = election.precincts;
    assert(hasSplits(p2!));

    renderSelect({
      election,
      onSelect: vi.fn(),
      configuredPrecinctsAndSplits: toPrecinctsOrSplitList([p1!, p2]),
      selectedPrecinctOrSplitId: p2.splits[1]!.id,
    });

    expect(screen.queryByText('Select ballot style…')).toBeNull();
    screen.getByText(p2.splits[1]!.name);
  });

  test('locked to the selection', async () => {
    const [p1, p2] = election.precincts;
    const ballotStyle = election.ballotStyles[0]!;
    const onSelect = vi.fn();

    renderSelect({
      election,
      onSelect,
      configuredPrecinctsAndSplits: toPrecinctsOrSplitList([p1!]),
      selectedBallotStyleId: ballotStyle.id,
      lockedToSelection: true,
    });

    const button = screen.getButton(p1!.name);
    expect(button).toHaveAttribute('data-variant', 'primary');
    expect(button).toBeEnabled();
    await userEvent.click(button);
    expect(onSelect).not.toHaveBeenCalled();

    renderSelect({
      election,
      onSelect,
      configuredPrecinctsAndSplits: toPrecinctsOrSplitList([p1!, p2!]),
      selectedPrecinctOrSplitId: p1!.id,
      lockedToSelection: true,
    });
    expect(screen.getByLabelText('Select ballot precinct')).toBeDisabled();
  });
});

describe('closed primary election', () => {
  const fixtures = electionPrimaryPrecinctSplitsFixtures;
  const baseElection = fixtures.readElection();
  const nonPartisanBallotStyle: BallotStyle = {
    ...baseElection.ballotStyles[0]!,
    groupId: '1-NP',
    id: '1-NP_en',
    languages: ['en'],
    partyId: undefined,
  };

  const election: Election = {
    ...baseElection,
    ballotStyles: [...baseElection.ballotStyles, nonPartisanBallotStyle],
    primaryType: 'closed',
  };

  test('single precinct configuration', async () => {
    const precinct = election.precincts[0]!;

    const onSelect = vi.fn();

    renderSelect({
      election,
      onSelect,
      configuredPrecinctsAndSplits: toPrecinctsOrSplitList([precinct]),
    });

    screen.getByText('Select ballot style:');
    screen.getButton('Fish');
    screen.getButton('Nonpartisan');
    await userEvent.click(screen.getButton('Mammal'));
    expect(onSelect).toHaveBeenCalledOnce();
    expect(onSelect).toHaveBeenCalledWith(precinct.id, '1-Ma_en');
  });

  test('highlights the selected party button', () => {
    const precinct = election.precincts[0]!;

    renderSelect({
      election,
      onSelect: vi.fn(),
      configuredPrecinctsAndSplits: toPrecinctsOrSplitList([precinct]),
      selectedBallotStyleId: '1-Ma_en',
    });

    expect(screen.getButton('Mammal')).toHaveAttribute(
      'data-variant',
      'primary'
    );
    expect(screen.getButton('Fish')).toHaveAttribute('data-variant', 'neutral');
  });

  test('single precinct configuration with splits', async () => {
    const [, , , precinct] = election.precincts;
    assert(hasSplits(precinct!));
    const onSelect = vi.fn();

    renderSelect({
      election,
      onSelect,
      configuredPrecinctsAndSplits: toPrecinctsOrSplitList([precinct]),
    });

    await userEvent.click(screen.getByText("Select voter's precinct…"));
    await userEvent.click(screen.getByText(precinct.splits[0]!.name));
    screen.getByText('Select ballot style:');
    screen.getButton('Fish');
    await userEvent.click(screen.getButton('Mammal'));
    expect(onSelect).toHaveBeenCalledOnce();
    expect(onSelect).toHaveBeenLastCalledWith(precinct.id, '3-Ma_en');

    onSelect.mockClear();

    await userEvent.click(screen.getByText(precinct.splits[0]!.name));
    await userEvent.click(screen.getByText(precinct.splits[1]!.name));
    screen.getByText('Select ballot style:');
    await userEvent.click(screen.getButton('Fish'));
    expect(onSelect).toHaveBeenCalledOnce();
    expect(onSelect).toHaveBeenLastCalledWith(precinct.id, '4-F_en');
  });

  test('all precincts configuration', async () => {
    const [p1, , , p4] = election.precincts;
    assert(hasSplits(p4!));
    const onSelect = vi.fn();

    renderSelect({
      election,
      onSelect,
      configuredPrecinctsAndSplits: toPrecinctsOrSplitList([p1!, p4]),
    });

    await userEvent.click(screen.getByText("Select voter's precinct…"));
    await userEvent.click(screen.getByText(p1!.name));
    await userEvent.click(screen.getButton('Mammal'));
    expect(onSelect).toHaveBeenCalledOnce();
    expect(onSelect).toHaveBeenLastCalledWith(p1!.id, '1-Ma_en');

    onSelect.mockClear();

    await userEvent.click(screen.getByText(p1!.name));
    await userEvent.click(screen.getByText(p4.splits[0]!.name));
    await userEvent.click(screen.getButton('Mammal'));
    expect(onSelect).toHaveBeenCalledOnce();
    expect(onSelect).toHaveBeenLastCalledWith(p4.id, '3-Ma_en');

    onSelect.mockClear();

    await userEvent.click(screen.getByText(p4.splits[0]!.name));
    await userEvent.click(screen.getByText(p4.splits[1]!.name));
    await userEvent.click(screen.getButton('Fish'));
    expect(onSelect).toHaveBeenCalledOnce();
    expect(onSelect).toHaveBeenLastCalledWith(p4.id, '4-F_en');
  });

  test('shows the selected precinct or split and its ballot styles', async () => {
    const [p1, , , p4] = election.precincts;
    assert(hasSplits(p4!));
    const onSelect = vi.fn();

    renderSelect({
      election,
      onSelect,
      configuredPrecinctsAndSplits: toPrecinctsOrSplitList([p1!, p4]),
      selectedPrecinctOrSplitId: p4.splits[0]!.id,
    });

    expect(screen.queryByText("Select voter's precinct…")).toBeNull();
    screen.getByText(p4.splits[0]!.name);

    await userEvent.click(screen.getButton('Fish'));
    expect(onSelect).toHaveBeenCalledOnce();
    expect(onSelect).toHaveBeenLastCalledWith(p4.id, '3-F_en');
  });

  test('locked to the selection', async () => {
    const [p1, , , p4] = election.precincts;
    assert(hasSplits(p4!));
    const onSelect = vi.fn();

    renderSelect({
      election,
      onSelect,
      configuredPrecinctsAndSplits: toPrecinctsOrSplitList([p1!, p4]),
      selectedPrecinctOrSplitId: p4.splits[0]!.id,
      selectedBallotStyleId: '3-F_en',
      lockedToSelection: true,
    });

    expect(screen.getByLabelText("Select voter's precinct")).toBeDisabled();
    const selectedButton = screen.getButton('Fish');
    expect(selectedButton).toHaveAttribute('data-variant', 'primary');
    expect(selectedButton).toBeEnabled();
    expect(screen.getButton('Mammal')).toBeDisabled();

    await userEvent.click(selectedButton);
    expect(onSelect).not.toHaveBeenCalled();
  });
});

describe('combined ballot primary election', () => {
  const electionDefinitionCombinedBallotPrimary =
    electionCombinedBallotPrimaryFixtures.readElectionDefinition();
  const { election } = electionDefinitionCombinedBallotPrimary;

  test('single precinct configuration', async () => {
    const precinct = election.precincts[0]!;
    const onSelect = vi.fn();

    renderSelect({
      election,
      onSelect,
      configuredPrecinctsAndSplits: toPrecinctsOrSplitList([precinct]),
    });

    // No party picker — pressing the precinct button immediately selects the
    // precinct's single (partyless) ballot style.
    await userEvent.click(screen.getButton(precinct.name));
    expect(onSelect).toHaveBeenCalledOnce();
    expect(onSelect).toHaveBeenCalledWith(precinct.id, 'ballot-style-1');
  });

  test('multiple precincts configuration', async () => {
    const [p1, p2] = election.precincts;
    const onSelect = vi.fn();

    renderSelect({
      election,
      onSelect,
      configuredPrecinctsAndSplits: toPrecinctsOrSplitList([p1!, p2!]),
    });

    await userEvent.click(screen.getByText('Select ballot style…'));
    await userEvent.click(screen.getByText(p2!.name));
    expect(onSelect).toHaveBeenCalledOnce();
    expect(onSelect).toHaveBeenLastCalledWith(p2!.id, 'ballot-style-2');
  });
});

function renderSelect(props: BallotStyleSelectProps) {
  render(<BallotStyleSelect {...props} />);
}

function toPrecinctsOrSplitList(precincts: Precinct[]): PrecinctOrSplit[] {
  const list: PrecinctOrSplit[] = [];

  for (const precinct of precincts) {
    if (!hasSplits(precinct)) {
      list.push({ precinct });
      continue;
    }

    for (const split of precinct.splits) {
      list.push({ precinct, split });
    }
  }

  return list;
}
