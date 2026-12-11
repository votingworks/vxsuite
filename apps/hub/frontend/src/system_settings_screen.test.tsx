import { afterEach, beforeEach, describe, expect, test } from 'vitest';
import {
  AdjudicationReason,
  DEFAULT_SYSTEM_SETTINGS,
  type SystemSettings,
} from '@votingworks/types';
import { userEvent } from '@testing-library/user-event';
import { assert, assertDefined, mapObject } from '@votingworks/basics';
import type { UserFeaturesConfig } from '@votingworks/hub-backend';
import {
  fireEvent,
  render,
  screen,
  within,
} from '../test/react_testing_library.ts';
import {
  type MockApiClient,
  createMockApiClient,
  mockUserFeatures,
  jurisdiction,
  provideApi,
  user,
  mockStateFeatures,
} from '../test/api_helpers.tsx';
import { withRoute } from '../test/routing_helpers.tsx';
import { routes } from './routes.ts';
import { SystemSettingsScreen } from './system_settings_screen.tsx';
import {
  electionInfoFromRecord,
  generalElectionRecord,
} from '../test/fixtures.ts';

const electionRecord = generalElectionRecord(jurisdiction.id);
const electionId = electionRecord.election.id;

let apiMock: MockApiClient;

beforeEach(() => {
  apiMock = createMockApiClient();
  apiMock.getUser.expectCallWith().resolves(user);
  apiMock.getResultsReportingUrl
    .expectCallWith()
    .resolves('http://test-results-url.com/report');
  apiMock.getElectionInfo
    .expectCallWith({ electionId })
    .resolves(electionInfoFromRecord(electionRecord));
  mockUserFeatures(apiMock);
  mockStateFeatures(apiMock, electionId);
});

afterEach(() => {
  apiMock.assertComplete();
});

function renderScreen() {
  render(
    provideApi(
      apiMock,
      withRoute(<SystemSettingsScreen />, {
        paramPath: routes.election(':electionId').systemSettings.path,
        path: routes.election(electionId).systemSettings.path,
      })
    )
  );
}

test('mark thresholds', async () => {
  apiMock.getSystemSettings
    .expectCallWith({ electionId })
    .resolves(electionRecord.systemSettings);
  renderScreen();
  await screen.findByRole('heading', { name: 'System Settings' });
  const editButton = await screen.findByRole('button', { name: 'Edit' });

  screen.getByRole('heading', { name: 'Scanner Thresholds' });

  const definiteInput = screen.getByRole('spinbutton', {
    name: 'Definite Mark Threshold',
  });
  expect(definiteInput).toBeDisabled();
  expect(definiteInput).toHaveValue(
    electionRecord.systemSettings.markThresholds.definite
  );

  const marginalInput = screen.getByRole('spinbutton', {
    name: 'Marginal Mark Threshold',
  });
  expect(marginalInput).toBeDisabled();
  expect(marginalInput).toHaveValue(
    electionRecord.systemSettings.markThresholds.marginal
  );

  await userEvent.click(editButton);

  // change from 0.07 to 0.08
  await userEvent.type(definiteInput, '{Backspace}8');
  // change from 0.05 to 0.06
  await userEvent.type(marginalInput, '{Backspace}6');

  const updatedSystemSettings: SystemSettings = {
    ...DEFAULT_SYSTEM_SETTINGS,
    markThresholds: {
      ...DEFAULT_SYSTEM_SETTINGS.markThresholds,
      definite: 0.08,
      marginal: 0.06,
    },
  };
  apiMock.updateSystemSettings
    .expectCallWith({ electionId, systemSettings: updatedSystemSettings })
    .resolves();
  apiMock.getSystemSettings
    .expectCallWith({ electionId })
    .resolves(updatedSystemSettings);
  await userEvent.click(screen.getByRole('button', { name: 'Save' }));

  await screen.findByRole('button', { name: 'Edit' });

  expect(definiteInput).toHaveValue(
    updatedSystemSettings.markThresholds.definite
  );
  expect(definiteInput).toBeDisabled();
  expect(marginalInput).toHaveValue(
    updatedSystemSettings.markThresholds.marginal
  );
  expect(marginalInput).toBeDisabled();
});

test('minimum detected scale', async () => {
  apiMock.getSystemSettings
    .expectCallWith({ electionId })
    .resolves(electionRecord.systemSettings);
  renderScreen();
  await screen.findByRole('heading', { name: 'System Settings' });
  const editButton = await screen.findByRole('button', { name: 'Edit' });

  screen.getByRole('heading', { name: 'Scanner Thresholds' });

  const minimumDetectedBallotScaleOverrideInput = screen.getByRole(
    'spinbutton',
    {
      name: 'Minimum Detected Ballot Scale Override',
    }
  );
  expect(minimumDetectedBallotScaleOverrideInput).toBeDisabled();
  expect(minimumDetectedBallotScaleOverrideInput).toHaveValue(null);

  await userEvent.click(editButton);

  await userEvent.type(
    minimumDetectedBallotScaleOverrideInput,
    '{Control>}a{/Control}0.995'
  );
  await userEvent.clear(minimumDetectedBallotScaleOverrideInput);
  expect(minimumDetectedBallotScaleOverrideInput).toHaveValue(null);
  await userEvent.type(minimumDetectedBallotScaleOverrideInput, '0.995');

  const updatedSystemSettings: SystemSettings = {
    ...DEFAULT_SYSTEM_SETTINGS,
    minimumDetectedBallotScaleOverride: 0.995,
  };
  apiMock.updateSystemSettings
    .expectCallWith({ electionId, systemSettings: updatedSystemSettings })
    .resolves();
  apiMock.getSystemSettings
    .expectCallWith({ electionId })
    .resolves(updatedSystemSettings);
  await userEvent.click(screen.getByRole('button', { name: 'Save' }));

  await screen.findByRole('button', { name: 'Edit' });
});

test('ballot image bit depth', async () => {
  apiMock.getSystemSettings
    .expectCallWith({ electionId })
    .resolves(electionRecord.systemSettings);
  renderScreen();
  await screen.findByRole('heading', { name: 'System Settings' });
  const editButton = await screen.findByRole('button', { name: 'Edit' });
  const section = assertDefined(
    screen.getByRole('heading', { name: 'Scanner Thresholds' }).parentElement
  );
  expectComboBoxValue(
    section,
    'Ballot Image Bit Depth',
    '2-bit (Black, White, and Two Grays)'
  );

  await userEvent.click(editButton);
  await expectSearchSelectValueThenEditValue(
    section,
    'Ballot Image Bit Depth',
    '2-bit (Black, White, and Two Grays)',
    '8-bit (Full Grayscale)'
  );

  const updatedSystemSettings: SystemSettings = {
    ...DEFAULT_SYSTEM_SETTINGS,
    ballotImageBitDepth: 8,
  };
  apiMock.updateSystemSettings
    .expectCallWith({ electionId, systemSettings: updatedSystemSettings })
    .resolves();
  apiMock.getSystemSettings
    .expectCallWith({ electionId })
    .resolves(updatedSystemSettings);
  await userEvent.click(screen.getByRole('button', { name: 'Save' }));

  await screen.findByRole('button', { name: 'Edit' });
});

test('adjudication reasons', async () => {
  apiMock.getSystemSettings
    .expectCallWith({ electionId })
    .resolves(electionRecord.systemSettings);
  renderScreen();
  await screen.findByRole('heading', { name: 'System Settings' });
  const editButton = await screen.findByRole('button', { name: 'Edit' });

  for (const option of screen.getAllByRole('checkbox')) {
    expect(option).toBeDisabled();
  }

  await userEvent.click(editButton);

  screen.getByRole('heading', { name: 'Adjudication Reasons' });
  for (const machine of ['VxScan', 'VxCentralScan']) {
    const select = screen.getByRole('group', { name: machine });
    const options = within(select).getAllByRole('checkbox');
    expect(options).toHaveLength(5);
    for (const option of options) {
      expect(option).not.toBeChecked();
    }
    expect(options[0]).toHaveTextContent('Overvote');
    expect(options[1]).toHaveTextContent('Undervote');
    expect(options[2]).toHaveTextContent('Marginal Mark');
    expect(options[3]).toHaveTextContent('Blank Ballot');
    expect(options[4]).toHaveTextContent('Unmarked Write-In');

    await userEvent.click(options[0]!);
    expect(options[0]).toBeChecked();
  }

  const admin = screen.getByRole('group', { name: 'VxAdmin' });
  const options = within(admin).getAllByRole('checkbox');
  expect(options).toHaveLength(4);
  for (const option of options) {
    expect(option).not.toBeChecked();
  }
  expect(options[0]).toHaveTextContent('Overvote');
  expect(options[1]).toHaveTextContent('Undervote');
  expect(options[2]).toHaveTextContent('Marginal Mark');
  expect(options[3]).toHaveTextContent('Blank Ballot');

  await userEvent.click(options[0]!);
  expect(options[0]).toBeChecked();

  const disallowOvervotes = screen.getByRole('checkbox', {
    name: 'Disallow Casting Overvotes',
  });
  expect(disallowOvervotes).not.toBeChecked();
  await userEvent.click(disallowOvervotes);
  expect(disallowOvervotes).toBeChecked();

  const limitToFlaggedContests = screen.getByRole('checkbox', {
    name: 'Limit Adjudication to Flagged Contests',
  });
  expect(limitToFlaggedContests).not.toBeChecked();
  await userEvent.click(limitToFlaggedContests);
  expect(limitToFlaggedContests).toBeChecked();

  const countOnlyAfterAdjudication = screen.getByRole('checkbox', {
    name: 'Count VxCentralScan Ballots Only After Adjudication',
  });
  expect(countOnlyAfterAdjudication).not.toBeChecked();
  await userEvent.click(countOnlyAfterAdjudication);
  expect(countOnlyAfterAdjudication).toBeChecked();

  const updatedSystemSettings: SystemSettings = {
    ...DEFAULT_SYSTEM_SETTINGS,
    precinctScanAdjudicationReasons: [AdjudicationReason.Overvote],
    centralScanAdjudicationReasons: [AdjudicationReason.Overvote],
    adminAdjudicationReasons: [AdjudicationReason.Overvote],
    disallowCastingOvervotes: true,
    limitAdminAdjudicationToFlaggedContests: true,
    countCentralScanBallotsOnlyAfterAdjudication: true,
  };
  apiMock.updateSystemSettings
    .expectCallWith({ electionId, systemSettings: updatedSystemSettings })
    .resolves();
  apiMock.getSystemSettings
    .expectCallWith({ electionId })
    .resolves(updatedSystemSettings);
  await userEvent.click(screen.getByRole('button', { name: 'Save' }));

  await screen.findByRole('button', { name: 'Edit' });

  for (const option of screen.getAllByRole('checkbox')) {
    expect(option).toBeDisabled();
    if (
      option.textContent === 'Overvote' ||
      option.textContent === 'Disallow Casting Overvotes' ||
      option.textContent === 'Limit Adjudication to Flagged Contests' ||
      option.textContent ===
        'Count VxCentralScan Ballots Only After Adjudication' ||
      option.textContent === 'Enable Summary Ballot Scanning on VxScan'
    ) {
      expect(option).toBeChecked();
    } else {
      expect(option).not.toBeChecked();
    }
  }
});

test('setting write-in text area threshold', async () => {
  apiMock.getSystemSettings
    .expectCallWith({ electionId })
    .resolves(electionRecord.systemSettings);
  renderScreen();
  await screen.findByRole('heading', { name: 'System Settings' });
  const editButton = await screen.findByRole('button', { name: 'Edit' });

  await userEvent.click(editButton);

  expect(
    screen.queryByText('Write-In Ink Area Threshold (mm²)')
  ).not.toBeInTheDocument();

  // VxCentralScan adjudication reason triggers the write-in area threshold input
  const centralScanContainer = screen.getByRole('group', {
    name: 'VxCentralScan',
  });
  const centralScanUnmarkedWriteIn = within(centralScanContainer).getByRole(
    'checkbox',
    { name: 'Unmarked Write-In' }
  );
  await userEvent.click(centralScanUnmarkedWriteIn);
  await screen.findByText('Write-In Ink Area Threshold (mm²)');
  await userEvent.click(centralScanUnmarkedWriteIn);
  expect(
    screen.queryByText('Write-In Ink Area Threshold (mm²)')
  ).not.toBeInTheDocument();

  // VxScan adjudication reason triggers the write-in area threshold input
  const scanContainer = screen.getByRole('group', { name: 'VxScan' });
  await userEvent.click(
    within(scanContainer).getByRole('checkbox', {
      name: 'Unmarked Write-In',
    })
  );

  await screen.findByText('Write-In Ink Area Threshold (mm²)');
  const thresholdInput = screen.getByRole('spinbutton', {
    name: 'Write-In Ink Area Threshold (mm²)',
  });
  expect(thresholdInput).toHaveValue(
    electionRecord.systemSettings.markThresholds.writeInInkAreaMm2
  );

  // change from 8 to 10
  await userEvent.type(thresholdInput, '{Control>}a{/Control}10');
  const updatedSystemSettings: SystemSettings = {
    ...DEFAULT_SYSTEM_SETTINGS,
    markThresholds: {
      ...DEFAULT_SYSTEM_SETTINGS.markThresholds,
      writeInInkAreaMm2: 10,
    },
    precinctScanAdjudicationReasons: [AdjudicationReason.UnmarkedWriteIn],
  };
  apiMock.updateSystemSettings
    .expectCallWith({ electionId, systemSettings: updatedSystemSettings })
    .resolves();
  apiMock.getSystemSettings
    .expectCallWith({ electionId })
    .resolves(updatedSystemSettings);
  await userEvent.click(screen.getByRole('button', { name: 'Save' }));

  await screen.findByRole('button', { name: 'Edit' });

  expect(thresholdInput).toHaveValue(
    updatedSystemSettings.markThresholds.writeInInkAreaMm2
  );
});

function expectComboBoxValue(
  container: HTMLElement,
  name: string,
  value: string
) {
  const selectElement = within(container).getByLabelText(name);
  expect(
    within(assertDefined(selectElement.parentElement)).getByText(value)
  ).toBeDefined();
}

async function expectSearchSelectValueThenEditValue(
  container: HTMLElement,
  elementName: string,
  initialValue: string,
  endingValue: string
) {
  expectComboBoxValue(container, elementName, initialValue);

  // Click SearchSelect
  await userEvent.click(within(container).getByLabelText(elementName));

  // Wait for option to render and select it
  const targetChoice = await screen.findByText(endingValue);
  expect(targetChoice).toBeDefined();
  await userEvent.click(targetChoice);

  expectComboBoxValue(container, elementName, endingValue);
}

async function expectUncheckedThenCheck(container: HTMLElement, name: string) {
  const checkboxElement = within(container).getByRole('checkbox', {
    name,
  });
  expect(checkboxElement).not.toBeChecked();
  await userEvent.click(checkboxElement);
  expect(checkboxElement).toBeChecked();
}

test('setting auth settings', async () => {
  apiMock.getSystemSettings
    .expectCallWith({ electionId })
    .resolves(electionRecord.systemSettings);
  const { systemSettings } = electionRecord;
  renderScreen();
  await screen.findByRole('heading', { name: 'System Settings' });
  const editButton = await screen.findByRole('button', { name: 'Edit' });

  await userEvent.click(editButton);

  expect(screen.queryByText('Authentication')).toBeInTheDocument();
  const authHeading = screen.getByRole('heading', {
    name: 'Authentication',
  });
  expect(authHeading).toBeDefined();
  const authContainer = assertDefined(authHeading.parentElement);

  await expectUncheckedThenCheck(authContainer, 'Enable Poll Worker PINs');

  await expectSearchSelectValueThenEditValue(
    authContainer,
    'Inactive Session Time Limit',
    `${systemSettings.auth.inactiveSessionTimeLimitMinutes} minutes`,
    '20 minutes'
  );

  await expectSearchSelectValueThenEditValue(
    authContainer,
    'Incorrect Pin Attempts Before Lockout',
    systemSettings.auth.numIncorrectPinAttemptsAllowedBeforeCardLockout.toString(),
    '10'
  );

  await expectSearchSelectValueThenEditValue(
    authContainer,
    'Starting Card Lockout Duration',
    `${systemSettings.auth.startingCardLockoutDurationSeconds.toString()} seconds`,
    '60 seconds'
  );

  await expectSearchSelectValueThenEditValue(
    authContainer,
    'Overall Session Time Limit',
    `${systemSettings.auth.overallSessionTimeLimitHours} hours`,
    '24 hours'
  );

  const updatedSystemSettings: SystemSettings = {
    ...DEFAULT_SYSTEM_SETTINGS,
    auth: {
      arePollWorkerCardPinsEnabled: true,
      inactiveSessionTimeLimitMinutes: 20,
      numIncorrectPinAttemptsAllowedBeforeCardLockout: 10,
      overallSessionTimeLimitHours: 24,
      startingCardLockoutDurationSeconds: 60,
    },
  };
  apiMock.updateSystemSettings
    .expectCallWith({ electionId, systemSettings: updatedSystemSettings })
    .resolves();
  apiMock.getSystemSettings
    .expectCallWith({ electionId })
    .resolves(updatedSystemSettings);
  await userEvent.click(screen.getByRole('button', { name: 'Save' }));

  await screen.findByRole('button', { name: 'Edit' });

  expectComboBoxValue(
    authContainer,
    'Starting Card Lockout Duration',
    '60 seconds'
  );
  expectComboBoxValue(authContainer, 'Overall Session Time Limit', '24 hours');
});

test('setting "other" system settings', async () => {
  apiMock.getSystemSettings
    .expectCallWith({ electionId })
    .resolves(electionRecord.systemSettings);
  renderScreen();
  await screen.findByRole('heading', { name: 'System Settings' });
  const editButton = await screen.findByRole('button', { name: 'Edit' });

  await userEvent.click(editButton);

  expect(screen.queryByText('Other')).toBeInTheDocument();
  const otherHeading = screen.getByRole('heading', {
    name: 'Other',
  });
  expect(otherHeading).toBeDefined();
  const otherContainer = assertDefined(otherHeading.parentElement);

  const checkboxLabels = [
    'Allow Official Ballots in Test Mode',
    'Disable Vertical Streak Detection',
    'Enable Shoeshine Mode on VxScan',
    'Include Redundant Metadata in CVRs',
  ];

  for (const label of checkboxLabels) {
    await expectUncheckedThenCheck(otherContainer, label);
  }

  const otherUndocumentedContainer = assertDefined(
    screen.getByRole('heading', { name: 'Other Undocumented' }).parentElement
  );
  for (const label of [
    'Transliterate Candidate Names',
    'Disable System Limit Checks',
  ]) {
    await expectUncheckedThenCheck(otherUndocumentedContainer, label);
  }

  const updatedSystemSettings: SystemSettings = {
    ...DEFAULT_SYSTEM_SETTINGS,
    allowOfficialBallotsInTestMode: true,
    precinctScanEnableShoeshineMode: true,
    castVoteRecordsIncludeRedundantMetadata: true,
    disableVerticalStreakDetection: true,
    shouldTransliterateCandidateNames: true,
    disableSystemLimitChecks: true,
  };
  apiMock.updateSystemSettings
    .expectCallWith({ electionId, systemSettings: updatedSystemSettings })
    .resolves();
  apiMock.getSystemSettings
    .expectCallWith({ electionId })
    .resolves(updatedSystemSettings);
  await userEvent.click(screen.getByRole('button', { name: 'Save' }));

  await screen.findByRole('button', { name: 'Edit' });

  expect(
    within(otherContainer).getByRole('checkbox', {
      name: 'Allow Official Ballots in Test Mode',
    })
  ).toBeChecked();
});

test('setting number of report copies on VxScan', async () => {
  apiMock.getSystemSettings
    .expectCallWith({ electionId })
    .resolves(electionRecord.systemSettings);
  renderScreen();
  await screen.findByRole('heading', { name: 'System Settings' });
  await screen.findByRole('button', { name: 'Edit' });

  const input = screen.getByRole('spinbutton', {
    name: 'Number of Report Copies on VxScan',
  });
  expect(input).toBeDisabled();
  // Empty (rather than a hardcoded 1) when unset, so it can be cleared/retyped
  expect(input).toHaveValue(null);

  await userEvent.click(screen.getByRole('button', { name: 'Edit' }));

  fireEvent.change(input, { target: { value: '3' } });

  const updatedSystemSettings: SystemSettings = {
    ...DEFAULT_SYSTEM_SETTINGS,
    precinctScanNumberOfReportCopies: 3,
  };
  apiMock.updateSystemSettings
    .expectCallWith({ electionId, systemSettings: updatedSystemSettings })
    .resolves();
  apiMock.getSystemSettings
    .expectCallWith({ electionId })
    .resolves(updatedSystemSettings);
  await userEvent.click(screen.getByRole('button', { name: 'Save' }));

  await screen.findByRole('button', { name: 'Edit' });
  expect(input).toHaveValue(3);
});

test('number of report copies can be cleared to remove the setting', async () => {
  apiMock.getSystemSettings.expectCallWith({ electionId }).resolves({
    ...electionRecord.systemSettings,
    precinctScanNumberOfReportCopies: 3,
  });
  renderScreen();
  await screen.findByRole('heading', { name: 'System Settings' });
  await screen.findByRole('button', { name: 'Edit' });

  const input = screen.getByRole('spinbutton', {
    name: 'Number of Report Copies on VxScan',
  });
  expect(input).toHaveValue(3);

  await userEvent.click(screen.getByRole('button', { name: 'Edit' }));

  // Clearing the input is allowed and removes the setting (defaulting to one
  // copy on the machine)
  fireEvent.change(input, { target: { value: '' } });
  expect(input).toHaveValue(null);

  const updatedSystemSettings: SystemSettings = {
    ...electionRecord.systemSettings,
    precinctScanNumberOfReportCopies: undefined,
  };
  apiMock.updateSystemSettings
    .expectCallWith({ electionId, systemSettings: updatedSystemSettings })
    .resolves();
  apiMock.getSystemSettings
    .expectCallWith({ electionId })
    .resolves(updatedSystemSettings);
  await userEvent.click(screen.getByRole('button', { name: 'Save' }));

  await screen.findByRole('button', { name: 'Edit' });
  expect(input).toHaveValue(null);
});

test('setting tally report minimum ballot count', async () => {
  apiMock.getSystemSettings
    .expectCallWith({ electionId })
    .resolves(electionRecord.systemSettings);
  renderScreen();
  await screen.findByRole('heading', { name: 'System Settings' });
  await screen.findByRole('button', { name: 'Edit' });

  const input = screen.getByRole('spinbutton', {
    name: 'Minimum Ballot Count for Tally Report Results',
  });
  expect(input).toBeDisabled();
  expect(input).toHaveValue(null);
  expect(input).toHaveAttribute('placeholder', '10');

  await userEvent.click(screen.getByRole('button', { name: 'Edit' }));

  fireEvent.change(input, { target: { value: '20' } });
  expect(input).toHaveValue(20);
  fireEvent.change(input, { target: { value: '' } });
  expect(input).toHaveValue(null);
  fireEvent.change(input, { target: { value: '21' } });

  const updatedSystemSettings: SystemSettings = {
    ...DEFAULT_SYSTEM_SETTINGS,
    tallyReportMinimumBallotCount: 21,
  };
  apiMock.updateSystemSettings
    .expectCallWith({ electionId, systemSettings: updatedSystemSettings })
    .resolves();
  apiMock.getSystemSettings
    .expectCallWith({ electionId })
    .resolves(updatedSystemSettings);
  await userEvent.click(screen.getByRole('button', { name: 'Save' }));

  await screen.findByRole('button', { name: 'Edit' });
  expect(input).toHaveValue(21);
});

test('unchecking a required boolean setting saves false', async () => {
  const systemSettings: SystemSettings = {
    ...electionRecord.systemSettings,
    disallowCastingOvervotes: true,
  };
  apiMock.getSystemSettings
    .expectCallWith({ electionId })
    .resolves(systemSettings);
  renderScreen();
  await screen.findByRole('heading', { name: 'System Settings' });
  await userEvent.click(await screen.findByRole('button', { name: 'Edit' }));

  await userEvent.click(
    screen.getByRole('checkbox', {
      name: 'Disallow Casting Overvotes',
      checked: true,
    })
  );

  const updatedSystemSettings: SystemSettings = {
    ...systemSettings,
    disallowCastingOvervotes: false,
  };
  apiMock.updateSystemSettings
    .expectCallWith({ electionId, systemSettings: updatedSystemSettings })
    .resolves();
  apiMock.getSystemSettings
    .expectCallWith({ electionId })
    .resolves(updatedSystemSettings);
  await userEvent.click(screen.getByRole('button', { name: 'Save' }));

  await screen.findByRole('button', { name: 'Edit' });
  expect(
    screen.getByRole('checkbox', { name: 'Disallow Casting Overvotes' })
  ).not.toBeChecked();
});

test('cancelling', async () => {
  const { systemSettings } = electionRecord;
  apiMock.getSystemSettings
    .expectCallWith({ electionId })
    .resolves(systemSettings);
  renderScreen();

  await screen.findByRole('heading', { name: 'System Settings' });
  const editButton = await screen.findByRole('button', { name: 'Edit' });
  await userEvent.click(editButton);

  const allowOfficialBallots = screen.getByRole('checkbox', {
    name: 'Allow Official Ballots in Test Mode',
  });
  expect(allowOfficialBallots).not.toBeChecked();
  await userEvent.click(allowOfficialBallots);
  expect(allowOfficialBallots).toBeChecked();

  await userEvent.click(screen.getByRole('button', { name: 'Cancel' }));
  screen.getByRole('button', { name: 'Edit' });
  expect(
    screen.getByRole('checkbox', {
      name: 'Allow Official Ballots in Test Mode',
    })
  ).not.toBeChecked();
});

test('all controls are disabled until clicking "Edit"', async () => {
  const systemSettings: SystemSettings = {
    ...electionRecord.systemSettings,
    electionDayPollsCloseTime: '20:00:00',
  };
  apiMock.getSystemSettings
    .expectCallWith({ electionId })
    .resolves(systemSettings);
  renderScreen();

  await screen.findByRole('heading', { name: 'System Settings' });
  await screen.findByRole('button', { name: 'Edit' });

  const allTextBoxes = document.body.querySelectorAll('input');

  for (const textbox of allTextBoxes) {
    expect(textbox.type).toMatch(/^text|number|time$/);
  }

  const allCheckboxes = document.body.querySelectorAll('[role=checkbox]');
  const allControls = [...allTextBoxes, ...allCheckboxes];

  expect(allControls).toHaveLength(54);

  for (const control of allControls) {
    expect(control).toBeDisabled();
  }

  await userEvent.click(screen.getByRole('button', { name: 'Edit' }));

  // Re-query for all controls because the Polls Closed input is
  // re-rendered after clicking "Edit"
  const allControlsAfterEdit = [
    ...document.body.querySelectorAll('input'),
    ...document.body.querySelectorAll('[role=checkbox]'),
  ];
  for (const control of allControlsAfterEdit) {
    expect(control).not.toBeDisabled();
  }
});

describe('other undocumented settings panel', () => {
  test('omitted when feature flag is off', async () => {
    mockUserFeatures(apiMock, { UNDOCUMENTED_SYSTEM_SETTINGS: false });

    apiMock.getSystemSettings
      .expectCallWith({ electionId })
      .resolves(electionRecord.systemSettings);

    renderScreen();

    await screen.findByRole('heading', { name: 'System Settings' });
    await screen.findByRole('button', { name: 'Edit' });
    expect(
      screen.queryByRole('heading', { name: 'Other Undocumented' })
    ).not.toBeInTheDocument();
    expect(
      screen.queryByText('Disable System Limit Checks')
    ).not.toBeInTheDocument();
  });
});

describe('BMD print mode', () => {
  test('editing', async () => {
    const mockSettingsInitial: SystemSettings = {
      ...electionRecord.systemSettings,
      bmdPrintMode: 'marks_on_preprinted_ballot',
    };

    apiMock.getSystemSettings
      .expectCallWith({ electionId })
      .resolves(mockSettingsInitial);

    renderScreen();
    await screen.findByText('VxMark Print Mode');

    await userEvent.click(screen.getByRole('button', { name: 'Edit' }));

    const section = assertDefined(
      screen.getByRole('heading', { name: 'Other' }).parentElement
    );
    await expectSearchSelectValueThenEditValue(
      section,
      'VxMark Print Mode',
      `Marks on Preprinted Ballots`,
      `Full Ballot Prints`
    );

    const mockSettingsFinal: SystemSettings = {
      ...mockSettingsInitial,
      bmdPrintMode: 'bubble_ballot',
    };
    apiMock.updateSystemSettings
      .expectCallWith({ electionId, systemSettings: mockSettingsFinal })
      .resolves();
    apiMock.getSystemSettings
      .expectCallWith({ electionId })
      .resolves(mockSettingsFinal);

    await userEvent.click(screen.getByRole('button', { name: 'Save' }));
  });

  test('omits default value from saved settings', async () => {
    const mockSettingsInitial: SystemSettings = {
      ...electionRecord.systemSettings,
      bmdPrintMode: 'bubble_ballot',
    };

    apiMock.getSystemSettings
      .expectCallWith({ electionId })
      .resolves(mockSettingsInitial);

    renderScreen();
    await screen.findByText('VxMark Print Mode');

    await userEvent.click(screen.getByRole('button', { name: 'Edit' }));

    const section = assertDefined(
      screen.getByRole('heading', { name: 'Other' }).parentElement
    );
    await expectSearchSelectValueThenEditValue(
      section,
      'VxMark Print Mode',
      `Full Ballot Prints`,
      `QR Code Summary Ballots`
    );

    const mockSettingsFinal: SystemSettings = {
      ...mockSettingsInitial,
      bmdPrintMode: undefined,
    };
    apiMock.updateSystemSettings
      .expectCallWith({ electionId, systemSettings: mockSettingsFinal })
      .resolves();
    apiMock.getSystemSettings
      .expectCallWith({ electionId })
      .resolves(mockSettingsFinal);

    await userEvent.click(screen.getByRole('button', { name: 'Save' }));

    expectComboBoxValue(
      section,
      'VxMark Print Mode',
      `QR Code Summary Ballots`
    );
  });
});

test.each<{
  userFeatures: Partial<UserFeaturesConfig>;
  checkboxLabel: string;
  isCheckboxExpected: boolean;
  expectedSavedSystemSettings?: Partial<SystemSettings>;
}>([
  {
    userFeatures: { UNDOCUMENTED_SYSTEM_SETTINGS: false },
    checkboxLabel: 'Enable Live Reporting',
    isCheckboxExpected: false,
  },
  {
    userFeatures: { UNDOCUMENTED_SYSTEM_SETTINGS: true },
    checkboxLabel: 'Enable Live Reporting',
    isCheckboxExpected: true,
    expectedSavedSystemSettings: {
      quickResultsReportingUrl: 'http://test-results-url.com/report',
    },
  },
  {
    userFeatures: { UNDOCUMENTED_SYSTEM_SETTINGS: false },
    checkboxLabel: 'Disable Alarms on VxScan',
    isCheckboxExpected: false,
  },
  {
    userFeatures: { UNDOCUMENTED_SYSTEM_SETTINGS: true },
    checkboxLabel: 'Disable Alarms on VxScan',
    isCheckboxExpected: true,
    expectedSavedSystemSettings: { precinctScanDisableAlarms: true },
  },
  {
    userFeatures: {},
    checkboxLabel: 'Enable Write-In Image Report on VxScan',
    isCheckboxExpected: true,
    expectedSavedSystemSettings: {
      precinctScanEnableWriteInImageReport: true,
    },
  },
  {
    userFeatures: { UNDOCUMENTED_SYSTEM_SETTINGS: false },
    checkboxLabel: 'Disable Screen Reader Audio on VxScan',
    isCheckboxExpected: false,
  },
  {
    userFeatures: { UNDOCUMENTED_SYSTEM_SETTINGS: true },
    checkboxLabel: 'Disable Screen Reader Audio on VxScan',
    isCheckboxExpected: true,
    expectedSavedSystemSettings: {
      precinctScanDisableScreenReaderAudio: true,
    },
  },
  {
    userFeatures: { UNDOCUMENTED_SYSTEM_SETTINGS: false },
    checkboxLabel: 'Disable System Limit Checks',
    isCheckboxExpected: false,
  },
  {
    userFeatures: { UNDOCUMENTED_SYSTEM_SETTINGS: true },
    checkboxLabel: 'Disable System Limit Checks',
    isCheckboxExpected: true,
    expectedSavedSystemSettings: { disableSystemLimitChecks: true },
  },
  {
    userFeatures: { UNDOCUMENTED_SYSTEM_SETTINGS: false },
    checkboxLabel: 'Disable Voter Help Buttons',
    isCheckboxExpected: false,
  },
  {
    userFeatures: { UNDOCUMENTED_SYSTEM_SETTINGS: true },
    checkboxLabel: 'Disable Voter Help Buttons',
    isCheckboxExpected: true,
    expectedSavedSystemSettings: { disableVoterHelpButtons: true },
  },
  {
    userFeatures: { UNDOCUMENTED_SYSTEM_SETTINGS: false },
    checkboxLabel: 'Enable Test Deck Printing',
    isCheckboxExpected: false,
  },
  {
    userFeatures: { UNDOCUMENTED_SYSTEM_SETTINGS: true },
    checkboxLabel: 'Enable Test Deck Printing',
    isCheckboxExpected: true,
    expectedSavedSystemSettings: { enableTestDeckPrinting: true },
  },
  {
    userFeatures: { UNDOCUMENTED_SYSTEM_SETTINGS: false },
    checkboxLabel: 'Split Election Definition',
    isCheckboxExpected: false,
  },
  {
    userFeatures: { UNDOCUMENTED_SYSTEM_SETTINGS: true },
    checkboxLabel: 'Split Election Definition',
    isCheckboxExpected: true,
    expectedSavedSystemSettings: { splitElectionDefinition: true },
  },
  {
    userFeatures: {},
    checkboxLabel: 'Enable Poll Worker Role on VxCentralScan',
    isCheckboxExpected: true,
    expectedSavedSystemSettings: { centralScanEnablePollWorkerRole: true },
  },
  {
    userFeatures: {},
    checkboxLabel: 'Include Signature Lines on VxAdmin Reports',
    isCheckboxExpected: true,
    expectedSavedSystemSettings: {
      includeSignatureLinesOnVxAdminReports: true,
    },
  },
  {
    userFeatures: {},
    checkboxLabel: 'Redact Tally Reports Below Minimum Ballot Count',
    isCheckboxExpected: true,
    expectedSavedSystemSettings: {
      redactTallyReportsBelowMinimumBallotCount: true,
    },
  },
  {
    userFeatures: {},
    checkboxLabel: 'Enable Printing Blank Ballots from VxMark',
    isCheckboxExpected: true,
    expectedSavedSystemSettings: { allowPrintingBlankBallotsFromVxMark: true },
  },
  {
    userFeatures: {},
    checkboxLabel: 'Enable QR Ballot Activation on VxMark',
    isCheckboxExpected: true,
    expectedSavedSystemSettings: { bmdEnableQrBallotActivation: true },
  },
])(
  'feature-flagged system settings toggles - $checkboxLabel',
  async ({
    userFeatures,
    checkboxLabel,
    isCheckboxExpected,
    expectedSavedSystemSettings,
  }) => {
    apiMock.getSystemSettings
      .expectCallWith({ electionId })
      .resolves(electionRecord.systemSettings);
    mockUserFeatures(apiMock, userFeatures);
    renderScreen();

    await screen.findByRole('heading', { name: 'System Settings' });
    const editButton = await screen.findByRole('button', { name: 'Edit' });
    if (!isCheckboxExpected) {
      expect(screen.queryByText(checkboxLabel)).not.toBeInTheDocument();
    } else {
      screen.getByText(checkboxLabel);

      await userEvent.click(editButton);
      await userEvent.click(
        screen.getByRole('checkbox', { name: checkboxLabel, checked: false })
      );

      assert(expectedSavedSystemSettings !== undefined);
      const updatedSystemSettings: SystemSettings = {
        ...electionRecord.systemSettings,
        ...expectedSavedSystemSettings,
      };
      apiMock.updateSystemSettings
        .expectCallWith({ electionId, systemSettings: updatedSystemSettings })
        .resolves();
      apiMock.getSystemSettings
        .expectCallWith({ electionId })
        .resolves(updatedSystemSettings);

      await userEvent.click(screen.getByRole('button', { name: 'Save' }));
      screen.getByRole('checkbox', { name: checkboxLabel, checked: true });

      await userEvent.click(
        await screen.findByRole('button', { name: 'Edit' })
      );
      await userEvent.click(
        screen.getByRole('checkbox', { name: checkboxLabel, checked: true })
      );

      const clearedSystemSettings: SystemSettings = {
        ...electionRecord.systemSettings,
        ...mapObject(expectedSavedSystemSettings, () => undefined),
      };
      apiMock.updateSystemSettings
        .expectCallWith({ electionId, systemSettings: clearedSystemSettings })
        .resolves();
      apiMock.getSystemSettings
        .expectCallWith({ electionId })
        .resolves(electionRecord.systemSettings);

      await userEvent.click(screen.getByRole('button', { name: 'Save' }));
      await screen.findByRole('button', { name: 'Edit' });
      screen.getByRole('checkbox', { name: checkboxLabel, checked: false });
    }
  }
);

describe('election day polls close time', () => {
  test('enforcement checkboxes disabled when no close time is set', async () => {
    apiMock.getSystemSettings
      .expectCallWith({ electionId })
      .resolves(electionRecord.systemSettings);
    renderScreen();
    await screen.findByRole('heading', { name: 'System Settings' });
    const editButton = await screen.findByRole('button', { name: 'Edit' });

    await userEvent.click(editButton);

    const disallowClosingPolls = screen.getByRole('checkbox', {
      name: 'Disallow Closing Polls Before Election Day Polls Close Time',
    });
    const disallowTabulation = screen.getByRole('checkbox', {
      name: 'Disallow VxAdmin Tabulation Before Election Day Polls Close Time',
    });

    expect(disallowClosingPolls).toBeDisabled();
    expect(disallowTabulation).toBeDisabled();

    // Setting a close time enables the checkboxes
    fireEvent.change(screen.getByLabelText('Election Day Polls Close Time'), {
      target: { value: '20:00' },
    });
    expect(disallowClosingPolls).not.toBeDisabled();
    expect(disallowTabulation).not.toBeDisabled();
  });

  test('disallow closing polls before close time', async () => {
    const initialSettings: SystemSettings = {
      ...electionRecord.systemSettings,
      electionDayPollsCloseTime: '20:00:00',
    };
    apiMock.getSystemSettings
      .expectCallWith({ electionId })
      .resolves(initialSettings);
    renderScreen();
    await screen.findByRole('heading', { name: 'System Settings' });
    const editButton = await screen.findByRole('button', { name: 'Edit' });

    await userEvent.click(editButton);
    await userEvent.click(
      screen.getByRole('checkbox', {
        name: 'Disallow Closing Polls Before Election Day Polls Close Time',
        checked: false,
      })
    );

    const updatedSettings: SystemSettings = {
      ...initialSettings,
      disallowClosingPollsBeforeElectionDayPollsCloseTime: true,
    };
    apiMock.updateSystemSettings
      .expectCallWith({ electionId, systemSettings: updatedSettings })
      .resolves();
    apiMock.getSystemSettings
      .expectCallWith({ electionId })
      .resolves(updatedSettings);

    await userEvent.click(screen.getByRole('button', { name: 'Save' }));
    screen.getByRole('checkbox', {
      name: 'Disallow Closing Polls Before Election Day Polls Close Time',
      checked: true,
    });
  });

  test('disallow VxAdmin tabulation before close time', async () => {
    const initialSettings: SystemSettings = {
      ...electionRecord.systemSettings,
      electionDayPollsCloseTime: '20:00:00',
    };
    apiMock.getSystemSettings
      .expectCallWith({ electionId })
      .resolves(initialSettings);
    renderScreen();
    await screen.findByRole('heading', { name: 'System Settings' });
    const editButton = await screen.findByRole('button', { name: 'Edit' });

    await userEvent.click(editButton);
    await userEvent.click(
      screen.getByRole('checkbox', {
        name: 'Disallow VxAdmin Tabulation Before Election Day Polls Close Time',
        checked: false,
      })
    );

    const updatedSettings: SystemSettings = {
      ...initialSettings,
      disallowVxAdminTabulationBeforeElectionDayPollsCloseTime: true,
    };
    apiMock.updateSystemSettings
      .expectCallWith({ electionId, systemSettings: updatedSettings })
      .resolves();
    apiMock.getSystemSettings
      .expectCallWith({ electionId })
      .resolves(updatedSettings);

    await userEvent.click(screen.getByRole('button', { name: 'Save' }));
    screen.getByRole('checkbox', {
      name: 'Disallow VxAdmin Tabulation Before Election Day Polls Close Time',
      checked: true,
    });
  });

  test('can set and update polls close time', async () => {
    const initialSettings: SystemSettings = {
      ...electionRecord.systemSettings,
      electionDayPollsCloseTime: '20:00:00',
    };
    apiMock.getSystemSettings
      .expectCallWith({ electionId })
      .resolves(initialSettings);
    renderScreen();
    await screen.findByRole('heading', { name: 'System Settings' });
    await screen.findByRole('button', { name: 'Edit' });

    const input = screen.getByLabelText<HTMLInputElement>(
      'Election Day Polls Close Time'
    );
    expect(input).toBeDisabled();
    expect(input).toHaveValue('20:00');

    await userEvent.click(screen.getByRole('button', { name: 'Edit' }));
    const inputAfterEdit = screen.getByLabelText<HTMLInputElement>(
      'Election Day Polls Close Time'
    );
    expect(inputAfterEdit).not.toBeDisabled();

    fireEvent.change(inputAfterEdit, { target: { value: '21:30' } });
    expect(inputAfterEdit).toHaveValue('21:30');

    const updatedSettings: SystemSettings = {
      ...initialSettings,
      electionDayPollsCloseTime: '21:30:00',
    };
    apiMock.updateSystemSettings
      .expectCallWith({ electionId, systemSettings: updatedSettings })
      .resolves();
    apiMock.getSystemSettings
      .expectCallWith({ electionId })
      .resolves(updatedSettings);

    await userEvent.click(screen.getByRole('button', { name: 'Save' }));
    await screen.findByRole('button', { name: 'Edit' });
    expect(
      screen.getByLabelText<HTMLInputElement>('Election Day Polls Close Time')
    ).toHaveValue('21:30');
  });

  test('clears to undefined when emptied', async () => {
    const initialSettings: SystemSettings = {
      ...electionRecord.systemSettings,
      electionDayPollsCloseTime: '20:00:00',
    };
    apiMock.getSystemSettings
      .expectCallWith({ electionId })
      .resolves(initialSettings);
    renderScreen();
    await screen.findByRole('heading', { name: 'System Settings' });
    const editButton = await screen.findByRole('button', { name: 'Edit' });

    await userEvent.click(editButton);
    const input = screen.getByLabelText('Election Day Polls Close Time');
    fireEvent.change(input, { target: { value: '' } });

    const updatedSettings: SystemSettings = {
      ...initialSettings,
      electionDayPollsCloseTime: undefined,
      disallowClosingPollsBeforeElectionDayPollsCloseTime: undefined,
      disallowVxAdminTabulationBeforeElectionDayPollsCloseTime: undefined,
    };
    apiMock.updateSystemSettings
      .expectCallWith({ electionId, systemSettings: updatedSettings })
      .resolves();
    apiMock.getSystemSettings
      .expectCallWith({ electionId })
      .resolves(updatedSettings);

    await userEvent.click(screen.getByRole('button', { name: 'Save' }));
    await screen.findByRole('button', { name: 'Edit' });
  });

  test('clearing close time also unchecks enforcement options', async () => {
    const initialSettings: SystemSettings = {
      ...electionRecord.systemSettings,
      electionDayPollsCloseTime: '20:00:00',
      disallowClosingPollsBeforeElectionDayPollsCloseTime: true,
      disallowVxAdminTabulationBeforeElectionDayPollsCloseTime: true,
    };
    apiMock.getSystemSettings
      .expectCallWith({ electionId })
      .resolves(initialSettings);
    renderScreen();
    await screen.findByRole('heading', { name: 'System Settings' });
    const editButton = await screen.findByRole('button', { name: 'Edit' });

    await userEvent.click(editButton);

    const disallowClosingPolls = screen.getByRole('checkbox', {
      name: 'Disallow Closing Polls Before Election Day Polls Close Time',
    });
    const disallowTabulation = screen.getByRole('checkbox', {
      name: 'Disallow VxAdmin Tabulation Before Election Day Polls Close Time',
    });

    expect(disallowClosingPolls).toBeChecked();
    expect(disallowTabulation).toBeChecked();

    fireEvent.change(screen.getByLabelText('Election Day Polls Close Time'), {
      target: { value: '' },
    });

    expect(disallowClosingPolls).not.toBeChecked();
    expect(disallowTabulation).not.toBeChecked();

    const updatedSettings: SystemSettings = {
      ...initialSettings,
      electionDayPollsCloseTime: undefined,
      disallowClosingPollsBeforeElectionDayPollsCloseTime: undefined,
      disallowVxAdminTabulationBeforeElectionDayPollsCloseTime: undefined,
    };
    apiMock.updateSystemSettings
      .expectCallWith({ electionId, systemSettings: updatedSettings })
      .resolves();
    apiMock.getSystemSettings
      .expectCallWith({ electionId })
      .resolves(updatedSettings);

    await userEvent.click(screen.getByRole('button', { name: 'Save' }));
    await screen.findByRole('button', { name: 'Edit' });
  });

  test('shows confirmation modal when polls close time is in the morning', async () => {
    const initialSettings: SystemSettings = {
      ...electionRecord.systemSettings,
      electionDayPollsCloseTime: '20:00:00',
    };
    apiMock.getSystemSettings
      .expectCallWith({ electionId })
      .resolves(initialSettings);
    renderScreen();
    await screen.findByRole('heading', { name: 'System Settings' });
    const editButton = await screen.findByRole('button', { name: 'Edit' });

    await userEvent.click(editButton);
    const input = screen.getByLabelText('Election Day Polls Close Time');
    fireEvent.change(input, { target: { value: '08:00' } });

    await userEvent.click(screen.getByRole('button', { name: 'Save' }));
    await screen.findByRole('heading', {
      name: 'Polls Close Time Is In The Morning',
    });

    // Cancelling dismisses the modal without saving
    await userEvent.click(screen.getByRole('button', { name: 'Cancel' }));
    expect(
      screen.queryByRole('heading', {
        name: 'Polls Close Time Is In The Morning',
      })
    ).not.toBeInTheDocument();

    // Confirming saves
    await userEvent.click(screen.getByRole('button', { name: 'Save' }));
    await screen.findByRole('heading', {
      name: 'Polls Close Time Is In The Morning',
    });

    const updatedSettings: SystemSettings = {
      ...initialSettings,
      electionDayPollsCloseTime: '08:00:00',
    };
    apiMock.updateSystemSettings
      .expectCallWith({ electionId, systemSettings: updatedSettings })
      .resolves();
    apiMock.getSystemSettings
      .expectCallWith({ electionId })
      .resolves(updatedSettings);

    await userEvent.click(
      screen.getByRole('button', { name: 'Save', hidden: false })
    );
    await screen.findByRole('button', { name: 'Edit' });
  });
});

test('validates streak width threshold must be less than max cumulative width', async () => {
  apiMock.getSystemSettings
    .expectCallWith({ electionId })
    .resolves(electionRecord.systemSettings);
  renderScreen();
  await screen.findByRole('heading', { name: 'System Settings' });
  const editButton = await screen.findByRole('button', { name: 'Edit' });

  await userEvent.click(editButton);

  const maxCumulativeStreakWidthInput = screen.getByRole<HTMLInputElement>(
    'spinbutton',
    {
      name: 'Max Cumulative Streak Width (Pixels)',
    }
  );
  const retryStreakWidthThresholdInput = screen.getByRole<HTMLInputElement>(
    'spinbutton',
    {
      name: 'Retry Streak Width Threshold (Pixels)',
    }
  );

  // Set max width to 5 and retry threshold to 5 (invalid: should be less than)
  await userEvent.clear(maxCumulativeStreakWidthInput);
  await userEvent.type(maxCumulativeStreakWidthInput, '{Control>}a{/Control}5');
  await userEvent.clear(retryStreakWidthThresholdInput);
  await userEvent.type(
    retryStreakWidthThresholdInput,
    '{Control>}a{/Control}5'
  );

  // The retry threshold input should have a validation error
  expect(retryStreakWidthThresholdInput.validity.valid).toEqual(false);
  expect(retryStreakWidthThresholdInput.validationMessage).toContain(
    'must be less than'
  );

  // Fix it by making retry threshold less than max width
  await userEvent.clear(retryStreakWidthThresholdInput);
  await userEvent.type(
    retryStreakWidthThresholdInput,
    '{Control>}a{/Control}3'
  );

  // Now both inputs should be valid
  expect(maxCumulativeStreakWidthInput.validity.valid).toEqual(true);
  expect(retryStreakWidthThresholdInput.validity.valid).toEqual(true);
});
