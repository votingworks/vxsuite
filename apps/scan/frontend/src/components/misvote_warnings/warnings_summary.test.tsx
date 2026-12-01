import { test, expect } from 'vitest';
import { render, screen } from '../../../test/react_testing_library.tsx';
import { generateContests } from './test_utils.test.ts';
import { WarningsSummary } from './warnings_summary.tsx';

test('renders all relevant warnings', () => {
  render(
    <WarningsSummary
      blankContests={generateContests(3)}
      marginalMarkContests={generateContests(4)}
      overvoteContests={generateContests(2)}
      partiallyVotedContests={generateContests(1)}
    />
  );

  const listItems = screen.getAllByRole('listitem').map((li) => li.textContent);
  expect(listItems).toEqual([
    expect.stringMatching(/no votes.+3/i),
    expect.stringMatching(/one or more votes remaining.+1/i),
    expect.stringMatching(/too many votes.+2/i),
    expect.stringMatching(/contests with one or more faint marks.+4/i),
  ]);
});

test('omits warnings with no contests listed', () => {
  render(
    <WarningsSummary
      blankContests={[]}
      marginalMarkContests={[]}
      overvoteContests={generateContests(2)}
      partiallyVotedContests={[]}
    />
  );

  const listItems = screen.getAllByRole('listitem').map((li) => li.textContent);
  expect(listItems).toEqual([expect.stringMatching(/too many votes.+2/i)]);
});
