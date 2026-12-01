import type React from 'react';
import { test, vi } from 'vitest';
import { userEvent } from '@testing-library/user-event';
import { render, screen } from '../../../test/react_testing_library.tsx';
import { PatDeviceIdentificationPage } from './pat_device_identification_page.tsx';

// Simple mock screen wrapper for testing
function MockScreenWrapper({
  children,
}: {
  children: React.ReactNode;
}): JSX.Element {
  return <div data-testid="mock-screen-wrapper">{children}</div>;
}

test('advances to next step', async () => {
  const onAllInputsIdentified = vi.fn();
  const onExitCalibration = vi.fn();

  render(
    <PatDeviceIdentificationPage
      onAllInputsIdentified={onAllInputsIdentified}
      onExitCalibration={onExitCalibration}
      ScreenWrapper={MockScreenWrapper}
    />
  );

  screen.getByText('Personal Assistive Technology Device Identification');
  screen.getByText('Activate either input to continue.');
  await userEvent.keyboard('1');
  screen.getByRole('heading', { name: 'Identify the "Move" Input' });
});
