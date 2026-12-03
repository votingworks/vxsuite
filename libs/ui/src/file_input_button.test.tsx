import type { ChangeEvent } from 'react';
import { expect, test, vi } from 'vitest';
import { userEvent } from '@testing-library/user-event';
import { fireEvent, render, screen } from '../test/react_testing_library.tsx';
import { FileInputButton } from './file_input_button.tsx';

const mockFile = new File(['mock contents'], 'mock-file.txt', {
  type: 'text/plain',
});

test('uses hidden file input', async () => {
  const onChange = vi.fn((event: ChangeEvent<HTMLInputElement>) => [
    ...event.target.files!,
  ]);
  render(<FileInputButton onChange={onChange}>Select file</FileInputButton>);

  const input = screen.getByLabelText('Select file');
  expect(input).toHaveAttribute('type', 'file');

  await userEvent.setup({ applyAccept: false }).upload(input, mockFile);
  expect(onChange).toHaveBeenCalledTimes(1);
  expect(onChange.mock.results[0]!.value).toEqual([mockFile]);
});

test('can be disabled', async () => {
  const onChange = vi.fn();
  render(
    <FileInputButton disabled onChange={onChange}>
      Select file
    </FileInputButton>
  );

  const input = screen.getByLabelText('Select file');
  expect(input).toBeDisabled();

  await userEvent.setup({ applyAccept: false }).upload(input, mockFile);
  expect(onChange).not.toHaveBeenCalled();
});

test('can be aria-disabled, keeping the input enabled but blocking clicks', () => {
  const onClick = vi.fn();
  render(
    <FileInputButton ariaDisabled onClick={onClick} onChange={vi.fn()}>
      Select file
    </FileInputButton>
  );

  const input = screen.getByLabelText('Select file');
  expect(input).toBeEnabled();
  expect(input).toHaveAttribute('aria-disabled', 'true');
  expect(input.closest('label')).toHaveAttribute('disabled');
  expect(fireEvent.click(input)).toEqual(false);
  expect(onClick).not.toHaveBeenCalled();
});

test('passes clicks to onClick', () => {
  const onClick = vi.fn();
  render(
    <FileInputButton onClick={onClick} onChange={vi.fn()}>
      Select file
    </FileInputButton>
  );

  fireEvent.click(screen.getByLabelText('Select file'));
  expect(onClick).toHaveBeenCalledTimes(1);
});
