import {
  electionGridLayoutNewHampshireTestBallotFixtures,
  sampleBallotImages,
} from '@votingworks/fixtures';
import {
  DEFAULT_MARK_THRESHOLDS,
  type SheetOf,
  type RgbaImageData,
} from '@votingworks/types';
import { beforeEach, expect, test, vi } from 'vitest';
import { interpretSheet } from './interpret.ts';
import { normalizeBallotMode } from './validation.ts';
import { makeInterpreterDb } from '../test/helpers/interpretation.ts';

vi.mock('./validation');

beforeEach(() => {
  vi.mocked(normalizeBallotMode).mockImplementation((input) => input);
});

test('blank sheet of paper', async () => {
  const sheet: SheetOf<RgbaImageData> = [
    await sampleBallotImages.blankPage.asImageData(),
    await sampleBallotImages.blankPage.asImageData(),
  ];

  const fixtures = electionGridLayoutNewHampshireTestBallotFixtures;
  const electionDefinition = fixtures.readElectionDefinition();
  const { precincts } = electionDefinition.election;

  const interpretation = await interpretSheet(
    {
      electionDefinition,
      validPrecinctIds: new Set(precincts.map((p) => p.id)),
      testMode: false,
      markThresholds: DEFAULT_MARK_THRESHOLDS,
      adjudicationReasons: [],
      dbPath: await makeInterpreterDb(electionDefinition),
    },
    (bs) => bs.orderedCandidatesByContest,
    sheet
  );

  expect(interpretation).toMatchSnapshot();
});
