import { Buffer } from 'node:buffer';
import { assert, assertDefined, err, find } from '@votingworks/basics';
import {
  electionPrimaryPrecinctSplitsFixtures,
  electionFamousNames2021Fixtures,
  electionGeneralFixtures,
} from '@votingworks/fixtures';
import { nhStateGeneralElectionFixtures } from '@votingworks/hmpb/fixtures';
import {
  type Election,
  hasSplits,
  HmpbBallotPaperSize,
  type PrecinctWithSplits,
  LanguageCode,
  BallotType,
  type Precinct,
  type PrecinctWithoutSplits,
  type YesNoContest,
} from '@votingworks/types';
import { readElectionPackageFromBuffer } from '@votingworks/backend';
import { ballotStyleHasPrecinctOrSplit } from '@votingworks/utils';
import { readFileSync } from 'node:fs';
import { vi, test, expect, afterAll } from 'vitest';
import {
  organizations,
  jurisdictions,
  users,
  nonVxUser,
  nhJurisdiction,
} from '../test/mocks.ts';
import {
  exportElectionPackage,
  getExportedFile,
  testSetupHelpers,
} from '../test/helpers.ts';

const nhUser = nonVxUser;
const signatureSvg = readFileSync('./test/mockSignature.svg').toString();

vi.setConfig({ testTimeout: 30_000 });

const { setupApp, cleanup } = testSetupHelpers();

afterAll(cleanup);

test('getBallotPreviewPdf returns a ballot pdf for NH election with split precincts and additional config options', async () => {
  const baseElectionDefinition =
    electionPrimaryPrecinctSplitsFixtures.readElectionDefinition();
  const election: Election = {
    ...baseElectionDefinition.election,
    state: 'New Hampshire',
    signature: {
      caption: 'Caption To Be Overwritten',
      image: 'Image To Be Overwritten',
    },
  };
  const { apiClient, auth0 } = await setupApp({
    organizations,
    jurisdictions,
    users,
  });

  auth0.setLoggedInUser(nhUser);
  const electionId = (
    await apiClient.loadElection({
      newId: 'new-election-id',
      jurisdictionId: nhJurisdiction.id,
      upload: {
        format: 'vxf',
        electionFileContents: Buffer.from(JSON.stringify(election)),
      },
    })
  ).unsafeUnwrap();
  const ballotStyles = await apiClient.listBallotStyles({ electionId });
  const precincts = await apiClient.listPrecincts({ electionId });

  const splitPrecinctIndex = precincts.findIndex((p) => hasSplits(p));
  assert(splitPrecinctIndex >= 0);
  const precinct = precincts[splitPrecinctIndex] as PrecinctWithSplits;
  const split = precinct.splits[0]!;
  split.clerkSignatureCaption = 'Test Clerk Caption';
  split.clerkSignatureImage = signatureSvg;
  split.electionTitleOverride = 'Test Election Title Override';

  (
    await apiClient.updatePrecinct({ electionId, updatedPrecinct: precinct })
  ).unsafeUnwrap();

  const ballotStyle = assertDefined(
    ballotStyles.find(
      (style) =>
        ballotStyleHasPrecinctOrSplit(style, { precinct, split }) &&
        style.languages.includes(LanguageCode.ENGLISH)
    )
  );

  const result = (
    await apiClient.getBallotPreviewPdf({
      electionId,
      precinctId: precinct.id,
      ballotStyleId: ballotStyle.id,
      ballotType: BallotType.Precinct,
      ballotMode: 'test',
    })
  ).unsafeUnwrap();

  await expect(result.pdfData).toMatchPdfSnapshot({ failureThreshold: 0.001 });
});

test('getBallotPreviewPdf returns a ballot pdf for nh precinct with no split', async () => {
  const baseElectionDefinition =
    electionFamousNames2021Fixtures.readElectionDefinition();
  const election: Election = {
    ...baseElectionDefinition.election,
    state: 'New Hampshire',
    signature: {
      image: signatureSvg,
      caption: 'Test Image Caption',
    },
  };
  const { apiClient, auth0 } = await setupApp({
    organizations,
    jurisdictions,
    users,
  });

  auth0.setLoggedInUser(nhUser);
  const electionId = (
    await apiClient.loadElection({
      newId: 'new-election-id',
      jurisdictionId: nhJurisdiction.id,
      upload: {
        format: 'vxf',
        electionFileContents: Buffer.from(JSON.stringify(election)),
      },
    })
  ).unsafeUnwrap();
  const ballotStyles = await apiClient.listBallotStyles({ electionId });
  const precincts = await apiClient.listPrecincts({ electionId });

  function hasDistrictIds(
    precinct: Precinct
  ): precinct is PrecinctWithoutSplits {
    return 'districtIds' in precinct && precinct.districtIds.length > 0;
  }

  const precinct = assertDefined(precincts.find((p) => hasDistrictIds(p)));

  const result = (
    await apiClient.getBallotPreviewPdf({
      electionId,
      precinctId: precinct.id,
      ballotStyleId: assertDefined(
        ballotStyles.find(
          (style) =>
            style.districts.includes(precinct.districtIds[0]!) &&
            style.languages.includes(LanguageCode.ENGLISH)
        )
      ).id,
      ballotType: BallotType.Precinct,
      ballotMode: 'test',
    })
  ).unsafeUnwrap();

  await expect(result.pdfData).toMatchPdfSnapshot({ failureThreshold: 0.001 });
});

test.each<{
  description: string;
  ballotMeasureDescription: string;
  isRenderSuccessful: boolean;
}>([
  {
    description: 'Many short paragraphs',
    ballotMeasureDescription: '<p>Text</p>'.repeat(50),
    isRenderSuccessful: true,
  },
  {
    description: 'One long paragraph',
    ballotMeasureDescription: `<p>${'Text '.repeat(10000)}</p>`,
    isRenderSuccessful: false,
  },
  {
    description: 'One short paragraph followed by one long paragraph',
    ballotMeasureDescription: `<p>Text</p><p>${'Text '.repeat(10000)}</p>`,
    isRenderSuccessful: false,
  },
])(
  'splitting long ballot measures across pages when using NH template - $description',
  async ({ ballotMeasureDescription, isRenderSuccessful }) => {
    const baseElectionDefinition =
      electionFamousNames2021Fixtures.readElectionDefinition();
    const election: Election = {
      ...baseElectionDefinition.election,
      contests: [
        ...baseElectionDefinition.election.contests,
        {
          id: 'long-ballot-measure',
          type: 'yesno',
          title: 'Long Ballot Measure',
          description: ballotMeasureDescription,
          options: [
            { id: 'yes-option', label: 'Yes' },
            { id: 'no-option', label: 'No' },
          ],
          districtId: baseElectionDefinition.election.districts[0]!.id,
        },
      ],
      signature: {
        image: signatureSvg,
        caption: 'Caption',
      },
    };
    const { apiClient, auth0 } = await setupApp({
      organizations,
      jurisdictions,
      users,
    });

    auth0.setLoggedInUser(nhUser);
    const electionId = (
      await apiClient.loadElection({
        newId: 'new-election-id',
        jurisdictionId: nhJurisdiction.id,
        upload: {
          format: 'vxf',
          electionFileContents: Buffer.from(JSON.stringify(election)),
        },
      })
    ).unsafeUnwrap();

    // IDs are updated after loading into VxHub so we can't refer to the original election
    // definition IDs
    const contests = await apiClient.listContests({ electionId });
    const precincts = await apiClient.listPrecincts({ electionId });
    const ballotStyles = await apiClient.listBallotStyles({ electionId });

    const contest = assertDefined(
      contests.find((c) => c.title === 'Long Ballot Measure')
    );
    const precinctId = assertDefined(
      precincts.find(
        (p) => 'districtIds' in p && p.districtIds.includes(contest.districtId)
      )
    ).id;
    const ballotStyleId = assertDefined(
      ballotStyles.find((bs) => bs.districts.includes(contest.districtId))
    ).id;

    const result = await apiClient.getBallotPreviewPdf({
      electionId,
      precinctId,
      ballotStyleId,
      ballotType: BallotType.Precinct,
      ballotMode: 'test',
    });

    if (isRenderSuccessful) {
      // eslint-disable-next-line vx/no-assert-result-predicates
      expect(result.isOk()).toEqual(true);
      const { pdfData } = result.unsafeUnwrap();
      await expect(pdfData).toMatchPdfSnapshot({ failureThreshold: 0.001 });
    } else {
      // eslint-disable-next-line vx/no-assert-result-predicates
      expect(result.isOk()).toEqual(false);
      expect(result).toEqual(
        err({
          error: 'contestTooLong',
          contest: expect.objectContaining({ id: contest.id }),
        })
      );
    }
  }
);

test('ballot measure contest editing with additional contest options', async () => {
  const election = electionGeneralFixtures.readElection();
  const { apiClient, auth0 } = await setupApp({
    organizations,
    jurisdictions,
    users,
  });

  auth0.setLoggedInUser(nhUser);
  const electionId = (
    await apiClient.loadElection({
      newId: 'new-election-id',
      jurisdictionId: nhJurisdiction.id,
      upload: {
        format: 'vxf',
        electionFileContents: Buffer.from(JSON.stringify(election)),
      },
    })
  ).unsafeUnwrap();

  const contests = await apiClient.listContests({ electionId });
  const ballotMeasureContest = find(
    contests,
    (contest) => contest.type === 'yesno'
  );
  expect(ballotMeasureContest.options.slice(2)).toEqual([]);

  const additionalOptions = [
    {
      id: 'additional-option-1',
      label: 'Additional Option 1',
    },
    {
      id: 'additional-option-2',
      label: 'Additional Option 2',
    },
  ];
  const expectedContest: YesNoContest = {
    ...ballotMeasureContest,
    options: [...ballotMeasureContest.options, ...additionalOptions],
  };
  (
    await apiClient.updateContest({
      electionId,
      updatedContest: expectedContest,
    })
  ).unsafeUnwrap();
  const updatedContests = await apiClient.listContests({ electionId });
  const updatedContest = find(
    updatedContests,
    (contest): contest is YesNoContest => contest.id === ballotMeasureContest.id
  );
  expect(updatedContest.options.slice(2)).toEqual(additionalOptions);
});

test('getBallotPreviewPdf routes Federal Office Only ballots for federalOfficeOnly variant', async () => {
  // Use the NH state general election fixture so the election has the contest
  // titles that NhStateBallot's isFederalOfficeContest matcher recognizes
  const { election } = nhStateGeneralElectionFixtures.allBallotProps[0]!;
  const { apiClient, auth0 } = await setupApp({
    organizations,
    jurisdictions,
    users,
  });

  auth0.setLoggedInUser(nhUser);
  const electionId = (
    await apiClient.loadElection({
      newId: 'new-election-id',
      jurisdictionId: nhJurisdiction.id,
      upload: {
        format: 'vxf',
        electionFileContents: Buffer.from(JSON.stringify(election)),
      },
    })
  ).unsafeUnwrap();

  await apiClient.setBallotTemplate({
    electionId,
    ballotTemplateId: 'NhStateBallot',
  });

  const ballotStyles = await apiClient.listBallotStyles({ electionId });
  const ballotStyle = assertDefined(
    ballotStyles.find((style) => style.languages.includes(LanguageCode.ENGLISH))
  );
  const precinct = (await apiClient.listPrecincts({ electionId }))[0]!;

  const nonFooResult = (
    await apiClient.getBallotPreviewPdf({
      electionId,
      precinctId: precinct.id,
      ballotStyleId: ballotStyle.id,
      ballotType: BallotType.Absentee,
      ballotMode: 'official',
      variant: undefined,
    })
  ).unsafeUnwrap();
  expect(nonFooResult.fileName).not.toMatch(/-foo\.pdf$/);

  const fooResult = (
    await apiClient.getBallotPreviewPdf({
      electionId,
      precinctId: precinct.id,
      ballotStyleId: ballotStyle.id,
      ballotType: BallotType.Absentee,
      ballotMode: 'official',
      variant: 'federalOfficeOnly',
    })
  ).unsafeUnwrap();
  expect(fooResult.fileName).toMatch(/-foo\.pdf$/);
});

test('absentee polling places imported into an NH election are not exported', async () => {
  const { apiClient, auth0, workspace, fileStorageClient } = await setupApp({
    organizations,
    jurisdictions,
    users,
  });
  auth0.setLoggedInUser(nhUser);

  const baseElection = electionGeneralFixtures.readElection();
  const election: Election = {
    ...baseElection,
    state: 'New Hampshire',
    signature: { caption: 'Test Clerk', image: signatureSvg },
    ballotLayout: {
      ...baseElection.ballotLayout,
      paperSize: HmpbBallotPaperSize.Legal,
    },
    // An imported absentee polling place should be dropped on import and never
    // appear in the export, since NH omits absentee polling places.
    pollingPlaces: [
      {
        id: 'imported-absentee',
        name: 'Imported Absentee Location',
        type: 'absentee',
        precincts: Object.fromEntries(
          baseElection.precincts.map((precinct) => [
            precinct.id,
            { type: 'whole' },
          ])
        ),
      },
    ],
  };

  const electionId = (
    await apiClient.loadElection({
      newId: 'new-election-id',
      jurisdictionId: nhJurisdiction.id,
      upload: {
        format: 'vxf',
        electionFileContents: Buffer.from(JSON.stringify(election)),
      },
    })
  ).unsafeUnwrap();

  const exportMeta = await exportElectionPackage({
    apiClient,
    workspace,
    fileStorageClient,
    electionId,
    electionSerializationFormat: 'vxf',
    shouldExportAudio: false,
    shouldExportSampleBallots: false,
    shouldExportTestBallots: false,
    numAuditIdBallots: undefined,
  });
  const electionPackageContents = getExportedFile({
    storage: fileStorageClient,
    jurisdictionId: nhJurisdiction.id,
    url: exportMeta.electionPackageUrl,
  });
  const { electionPackage } = (
    await readElectionPackageFromBuffer(electionPackageContents)
  ).unsafeUnwrap();

  const exportedPollingPlaces =
    electionPackage.electionDefinition.election.pollingPlaces ?? [];
  // NH generates election day places on export and omits absentee places, so
  // the imported absentee place does not survive.
  expect(exportedPollingPlaces.length).toBeGreaterThan(0);
  expect(
    exportedPollingPlaces.every((place) => place.type === 'election_day')
  ).toEqual(true);
});
