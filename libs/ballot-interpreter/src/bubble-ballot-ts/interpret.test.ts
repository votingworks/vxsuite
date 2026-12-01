import { assertDefined, ok, unique } from '@votingworks/basics';
import {
  electionGridLayoutNewHampshireTestBallotFixtures,
  makeTemporaryFileAsync,
} from '@votingworks/fixtures';
import { vxFamousNamesFixtures } from '@votingworks/hmpb/fixtures';
import { toImageBuffer, writeImageData } from '@votingworks/image-utils';
import {
  asSheet,
  gridPositionsFromBallotPositions,
  mapSheet,
} from '@votingworks/types';
import { expect, test } from 'vitest';
import {
  makeInterpreterDb,
  pdfToPageImages,
} from '../../test/helpers/interpretation.ts';
import { interpret } from './interpret.ts';

const electionGridLayoutNewHampshireTestBallotDefinition =
  electionGridLayoutNewHampshireTestBallotFixtures.readElectionDefinition();

test('interpret with bad election data in the DB', async () => {
  const ballotImages = asSheet(
    await pdfToPageImages(vxFamousNamesFixtures.markedBallotPath).toArray()
  );

  await expect(
    interpret({
      ballotImages,
      dbPath: await makeInterpreterDb(
        electionGridLayoutNewHampshireTestBallotDefinition,
        { electionData: '{"bad":"election"}' }
      ),
    })
  ).rejects.toThrow('parsing election: missing field `title`');
});

test('interpret with bad ballot image paths', async () => {
  const { electionDefinition } = vxFamousNamesFixtures;

  await expect(
    interpret({
      ballotImages: ['a', 'b'],
      dbPath: await makeInterpreterDb(electionDefinition),
    })
  ).rejects.toThrow(/No such file or directory/);
});

test('interpret with unreadable DB', async () => {
  const ballotImages = asSheet(
    await pdfToPageImages(vxFamousNamesFixtures.markedBallotPath).toArray()
  );

  await expect(
    interpret({
      ballotImages,
      dbPath: '/nonexistent/ballots.db',
    })
  ).rejects.toThrow(/connecting to election DB/);
});

test('interpret `ImageData` objects', async () => {
  const { electionDefinition } = vxFamousNamesFixtures;
  const ballotImages = asSheet(
    await pdfToPageImages(vxFamousNamesFixtures.markedBallotPath).toArray()
  );
  const result = await interpret({
    ballotImages,
    dbPath: await makeInterpreterDb(electionDefinition),
  });
  expect(result).toEqual(ok(expect.anything()));

  const { front, back } = result.unsafeUnwrap();

  const gridPositions = gridPositionsFromBallotPositions(
    assertDefined(electionDefinition.election.ballotStyles[0]?.ballotPositions)
  );

  // Layout should contain all the contests in order
  expect(
    [...front.contestLayouts, ...back.contestLayouts].map(
      (layout) => layout.contestId
    )
  ).toEqual(unique(gridPositions.map((position) => position.contestId)));

  // Each contest should contain all the options in order
  for (const contestLayout of [
    ...front.contestLayouts,
    ...back.contestLayouts,
  ]) {
    expect(contestLayout.options.map((option) => option.optionId)).toEqual(
      gridPositions
        .filter((position) => position.contestId === contestLayout.contestId)
        .map((position) =>
          position.type === 'option'
            ? position.optionId
            : `write-in-${position.writeInIndex}`
        )
    );
  }

  expect(front.contestLayouts).toMatchSnapshot();
  expect(back.contestLayouts).toMatchSnapshot();

  expect(
    [...front.marks, ...back.marks].map(([position, mark]) => ({
      contestId: position.contestId,
      optionId:
        position.type === 'option'
          ? position.optionId
          : `write-in-${position.writeInIndex}`,
      score: mark?.fillScore,
    }))
  ).toMatchInlineSnapshot(`
    [
      {
        "contestId": "mayor",
        "optionId": "sherlock-holmes",
        "score": 0.5778846144676208,
      },
      {
        "contestId": "mayor",
        "optionId": "sherlock-holmes",
        "score": 0.5778846144676208,
      },
      {
        "contestId": "mayor",
        "optionId": "thomas-edison",
        "score": 0,
      },
      {
        "contestId": "mayor",
        "optionId": "write-in-0",
        "score": 0.5788461565971375,
      },
      {
        "contestId": "controller",
        "optionId": "winston-churchill",
        "score": 0,
      },
      {
        "contestId": "controller",
        "optionId": "oprah-winfrey",
        "score": 0,
      },
      {
        "contestId": "controller",
        "optionId": "louis-armstrong",
        "score": 0,
      },
      {
        "contestId": "controller",
        "optionId": "write-in-0",
        "score": 0,
      },
      {
        "contestId": "attorney",
        "optionId": "john-snow",
        "score": 0.5778846144676208,
      },
      {
        "contestId": "attorney",
        "optionId": "mark-twain",
        "score": 0,
      },
      {
        "contestId": "attorney",
        "optionId": "write-in-0",
        "score": 0.5778846144676208,
      },
      {
        "contestId": "public-works-director",
        "optionId": "benjamin-franklin",
        "score": 0,
      },
      {
        "contestId": "public-works-director",
        "optionId": "robert-downey-jr",
        "score": 0,
      },
      {
        "contestId": "public-works-director",
        "optionId": "bill-nye",
        "score": 0,
      },
      {
        "contestId": "public-works-director",
        "optionId": "write-in-0",
        "score": 0,
      },
      {
        "contestId": "chief-of-police",
        "optionId": "natalie-portman",
        "score": 0.5778846144676208,
      },
      {
        "contestId": "chief-of-police",
        "optionId": "frank-sinatra",
        "score": 0,
      },
      {
        "contestId": "chief-of-police",
        "optionId": "andy-warhol",
        "score": 0,
      },
      {
        "contestId": "chief-of-police",
        "optionId": "alfred-hitchcock",
        "score": 0,
      },
      {
        "contestId": "chief-of-police",
        "optionId": "write-in-0",
        "score": 0.5778846144676208,
      },
      {
        "contestId": "parks-and-recreation-director",
        "optionId": "charles-darwin",
        "score": 0,
      },
      {
        "contestId": "parks-and-recreation-director",
        "optionId": "stephen-hawking",
        "score": 0,
      },
      {
        "contestId": "parks-and-recreation-director",
        "optionId": "johan-sebastian-bach",
        "score": 0,
      },
      {
        "contestId": "parks-and-recreation-director",
        "optionId": "alexander-graham-bell",
        "score": 0,
      },
      {
        "contestId": "parks-and-recreation-director",
        "optionId": "write-in-0",
        "score": 0,
      },
      {
        "contestId": "board-of-alderman",
        "optionId": "helen-keller",
        "score": 0.5778846144676208,
      },
      {
        "contestId": "board-of-alderman",
        "optionId": "steve-jobs",
        "score": 0.5778846144676208,
      },
      {
        "contestId": "board-of-alderman",
        "optionId": "nikola-tesla",
        "score": 0.5778846144676208,
      },
      {
        "contestId": "board-of-alderman",
        "optionId": "vincent-van-gogh",
        "score": 0.5778846144676208,
      },
      {
        "contestId": "board-of-alderman",
        "optionId": "pablo-picasso",
        "score": 0,
      },
      {
        "contestId": "board-of-alderman",
        "optionId": "wolfgang-amadeus-mozart",
        "score": 0,
      },
      {
        "contestId": "board-of-alderman",
        "optionId": "write-in-0",
        "score": 0,
      },
      {
        "contestId": "board-of-alderman",
        "optionId": "write-in-1",
        "score": 0,
      },
      {
        "contestId": "board-of-alderman",
        "optionId": "write-in-2",
        "score": 0.5778846144676208,
      },
      {
        "contestId": "board-of-alderman",
        "optionId": "write-in-3",
        "score": 0,
      },
      {
        "contestId": "city-council",
        "optionId": "marie-curie",
        "score": 0.5778846144676208,
      },
      {
        "contestId": "city-council",
        "optionId": "indiana-jones",
        "score": 0,
      },
      {
        "contestId": "city-council",
        "optionId": "mona-lisa",
        "score": 0,
      },
      {
        "contestId": "city-council",
        "optionId": "jackie-chan",
        "score": 0,
      },
      {
        "contestId": "city-council",
        "optionId": "tim-allen",
        "score": 0,
      },
      {
        "contestId": "city-council",
        "optionId": "mark-antony",
        "score": 0,
      },
      {
        "contestId": "city-council",
        "optionId": "harriet-tubman",
        "score": 0,
      },
      {
        "contestId": "city-council",
        "optionId": "martin-luther-king",
        "score": 0.5778846144676208,
      },
      {
        "contestId": "city-council",
        "optionId": "marilyn-monroe",
        "score": 0.5778846144676208,
      },
      {
        "contestId": "city-council",
        "optionId": "write-in-0",
        "score": 0,
      },
      {
        "contestId": "city-council",
        "optionId": "write-in-1",
        "score": 0,
      },
      {
        "contestId": "city-council",
        "optionId": "write-in-2",
        "score": 0,
      },
      {
        "contestId": "city-council",
        "optionId": "write-in-3",
        "score": 0,
      },
    ]
  `);
});

test('interpret images from paths', async () => {
  const { electionDefinition } = vxFamousNamesFixtures;
  const ballotImages = asSheet(
    await pdfToPageImages(vxFamousNamesFixtures.markedBallotPath).toArray()
  );
  const ballotImagePaths = await mapSheet(ballotImages, async (imageData) => {
    const path = await makeTemporaryFileAsync({ postfix: '.png' });
    await writeImageData(path, imageData);
    return path;
  });

  const result = await interpret({
    ballotImages: ballotImagePaths,
    dbPath: await makeInterpreterDb(electionDefinition),
  });
  expect(result).toEqual(ok(expect.anything()));

  const { front, back } = result.unsafeUnwrap();

  const gridPositions = gridPositionsFromBallotPositions(
    assertDefined(electionDefinition.election.ballotStyles[0]?.ballotPositions)
  );

  // Layout should contain all the contests in order
  expect(
    [...front.contestLayouts, ...back.contestLayouts].map(
      (layout) => layout.contestId
    )
  ).toEqual(unique(gridPositions.map((position) => position.contestId)));

  // Each contest should contain all the options in order
  for (const contestLayout of [
    ...front.contestLayouts,
    ...back.contestLayouts,
  ]) {
    expect(contestLayout.options.map((option) => option.optionId)).toEqual(
      gridPositions
        .filter((position) => position.contestId === contestLayout.contestId)
        .map((position) =>
          position.type === 'option'
            ? position.optionId
            : `write-in-${position.writeInIndex}`
        )
    );
  }

  expect(front.contestLayouts).toMatchSnapshot();
  expect(back.contestLayouts).toMatchSnapshot();

  expect(
    [...front.marks, ...back.marks].map(([position, mark]) => ({
      contestId: position.contestId,
      optionId:
        position.type === 'option'
          ? position.optionId
          : `write-in-${position.writeInIndex}`,
      score: mark?.fillScore,
    }))
  ).toMatchInlineSnapshot(`
    [
      {
        "contestId": "mayor",
        "optionId": "sherlock-holmes",
        "score": 0.5778846144676208,
      },
      {
        "contestId": "mayor",
        "optionId": "sherlock-holmes",
        "score": 0.5778846144676208,
      },
      {
        "contestId": "mayor",
        "optionId": "thomas-edison",
        "score": 0,
      },
      {
        "contestId": "mayor",
        "optionId": "write-in-0",
        "score": 0.5788461565971375,
      },
      {
        "contestId": "controller",
        "optionId": "winston-churchill",
        "score": 0,
      },
      {
        "contestId": "controller",
        "optionId": "oprah-winfrey",
        "score": 0,
      },
      {
        "contestId": "controller",
        "optionId": "louis-armstrong",
        "score": 0,
      },
      {
        "contestId": "controller",
        "optionId": "write-in-0",
        "score": 0,
      },
      {
        "contestId": "attorney",
        "optionId": "john-snow",
        "score": 0.5778846144676208,
      },
      {
        "contestId": "attorney",
        "optionId": "mark-twain",
        "score": 0,
      },
      {
        "contestId": "attorney",
        "optionId": "write-in-0",
        "score": 0.5778846144676208,
      },
      {
        "contestId": "public-works-director",
        "optionId": "benjamin-franklin",
        "score": 0,
      },
      {
        "contestId": "public-works-director",
        "optionId": "robert-downey-jr",
        "score": 0,
      },
      {
        "contestId": "public-works-director",
        "optionId": "bill-nye",
        "score": 0,
      },
      {
        "contestId": "public-works-director",
        "optionId": "write-in-0",
        "score": 0,
      },
      {
        "contestId": "chief-of-police",
        "optionId": "natalie-portman",
        "score": 0.5778846144676208,
      },
      {
        "contestId": "chief-of-police",
        "optionId": "frank-sinatra",
        "score": 0,
      },
      {
        "contestId": "chief-of-police",
        "optionId": "andy-warhol",
        "score": 0,
      },
      {
        "contestId": "chief-of-police",
        "optionId": "alfred-hitchcock",
        "score": 0,
      },
      {
        "contestId": "chief-of-police",
        "optionId": "write-in-0",
        "score": 0.5778846144676208,
      },
      {
        "contestId": "parks-and-recreation-director",
        "optionId": "charles-darwin",
        "score": 0,
      },
      {
        "contestId": "parks-and-recreation-director",
        "optionId": "stephen-hawking",
        "score": 0,
      },
      {
        "contestId": "parks-and-recreation-director",
        "optionId": "johan-sebastian-bach",
        "score": 0,
      },
      {
        "contestId": "parks-and-recreation-director",
        "optionId": "alexander-graham-bell",
        "score": 0,
      },
      {
        "contestId": "parks-and-recreation-director",
        "optionId": "write-in-0",
        "score": 0,
      },
      {
        "contestId": "board-of-alderman",
        "optionId": "helen-keller",
        "score": 0.5778846144676208,
      },
      {
        "contestId": "board-of-alderman",
        "optionId": "steve-jobs",
        "score": 0.5778846144676208,
      },
      {
        "contestId": "board-of-alderman",
        "optionId": "nikola-tesla",
        "score": 0.5778846144676208,
      },
      {
        "contestId": "board-of-alderman",
        "optionId": "vincent-van-gogh",
        "score": 0.5778846144676208,
      },
      {
        "contestId": "board-of-alderman",
        "optionId": "pablo-picasso",
        "score": 0,
      },
      {
        "contestId": "board-of-alderman",
        "optionId": "wolfgang-amadeus-mozart",
        "score": 0,
      },
      {
        "contestId": "board-of-alderman",
        "optionId": "write-in-0",
        "score": 0,
      },
      {
        "contestId": "board-of-alderman",
        "optionId": "write-in-1",
        "score": 0,
      },
      {
        "contestId": "board-of-alderman",
        "optionId": "write-in-2",
        "score": 0.5778846144676208,
      },
      {
        "contestId": "board-of-alderman",
        "optionId": "write-in-3",
        "score": 0,
      },
      {
        "contestId": "city-council",
        "optionId": "marie-curie",
        "score": 0.5778846144676208,
      },
      {
        "contestId": "city-council",
        "optionId": "indiana-jones",
        "score": 0,
      },
      {
        "contestId": "city-council",
        "optionId": "mona-lisa",
        "score": 0,
      },
      {
        "contestId": "city-council",
        "optionId": "jackie-chan",
        "score": 0,
      },
      {
        "contestId": "city-council",
        "optionId": "tim-allen",
        "score": 0,
      },
      {
        "contestId": "city-council",
        "optionId": "mark-antony",
        "score": 0,
      },
      {
        "contestId": "city-council",
        "optionId": "harriet-tubman",
        "score": 0,
      },
      {
        "contestId": "city-council",
        "optionId": "martin-luther-king",
        "score": 0.5778846144676208,
      },
      {
        "contestId": "city-council",
        "optionId": "marilyn-monroe",
        "score": 0.5778846144676208,
      },
      {
        "contestId": "city-council",
        "optionId": "write-in-0",
        "score": 0,
      },
      {
        "contestId": "city-council",
        "optionId": "write-in-1",
        "score": 0,
      },
      {
        "contestId": "city-council",
        "optionId": "write-in-2",
        "score": 0,
      },
      {
        "contestId": "city-council",
        "optionId": "write-in-3",
        "score": 0,
      },
    ]
  `);

  // no write ins scored by default
  expect(front.writeIns).toHaveLength(0);
  expect(back.writeIns).toHaveLength(0);
});

test('score write in areas', async () => {
  const { electionDefinition } = vxFamousNamesFixtures;
  const ballotImages = asSheet(
    await pdfToPageImages(vxFamousNamesFixtures.markedBallotPath).toArray()
  );

  const result = await interpret({
    ballotImages,
    scoreWriteIns: true,
    dbPath: await makeInterpreterDb(electionDefinition),
  });
  expect(result).toEqual(ok(expect.anything()));

  const { front, back } = result.unsafeUnwrap();

  expect(front.writeIns).toMatchSnapshot();
  expect(back.writeIns).toMatchSnapshot();
});

test('interpret encoded images', async () => {
  const { electionDefinition } = vxFamousNamesFixtures;
  const ballotImages = asSheet(
    await pdfToPageImages(vxFamousNamesFixtures.markedBallotPath).toArray()
  );
  const dbPath = await makeInterpreterDb(electionDefinition);

  const fromEncoded = await interpret({
    ballotImages: mapSheet(ballotImages, (imageData) => ({
      encoded: toImageBuffer(imageData),
    })),
    dbPath,
  });
  expect(fromEncoded).toEqual(ok(expect.anything()));
  expect(fromEncoded).toEqual(await interpret({ ballotImages, dbPath }));
});

test('interpret rejects undecodable encoded images', async () => {
  const { electionDefinition } = vxFamousNamesFixtures;

  await expect(
    interpret({
      ballotImages: [
        { encoded: new Uint8Array([1, 2, 3]) },
        { encoded: new Uint8Array([1, 2, 3]) },
      ],
      dbPath: await makeInterpreterDb(electionDefinition),
    })
  ).rejects.toThrow(/format could not be determined/);
});
