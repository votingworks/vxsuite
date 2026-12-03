import { describe, expect, test, vi, afterEach } from 'vitest';
import { userEvent } from '@testing-library/user-event';
import { Buffer } from 'node:buffer';
import { err, ok } from '@votingworks/basics';
import type { ImageFileReadError } from '@votingworks/utils';
import {
  fireEvent,
  render,
  screen,
  waitFor,
} from '../test/react_testing_library.ts';
import { createMockApiClient } from '../test/api_helpers.tsx';
import { createElectionDefinitionApi } from './api.ts';
import {
  ElectionDefinitionContextProvider,
  type ElectionDefinitionContextProviderProps,
  type PickImageFile,
} from './election_definition_context.tsx';
import { ImageInput } from './image_input.tsx';
import {
  normalizeImageToSvg,
  type NormalizeParams,
} from './image_normalization.ts';

vi.mock('./image_normalization', { spy: true });

describe('ImageInput', () => {
  test('accepts and sanitizes SVGs', async () => {
    const onChange = vi.fn();
    const unsafeContents = '<svg><script>alert("unsafe")</script></svg>';
    const sanitizedContents = '<svg></svg>';
    const svgFile = new File([unsafeContents], 'image.svg', {
      type: 'image/svg+xml',
    });
    render(
      <ImageInput
        value={undefined}
        onChange={onChange}
        buttonLabel="Upload"
        removeButtonLabel="Remove"
        normalizeParams={{ maxWidthPx: 300 }}
      />
    );
    const input = screen.getByLabelText('Upload');
    await userEvent.upload(input, svgFile);
    await waitFor(() =>
      expect(onChange).toHaveBeenCalledWith(sanitizedContents)
    );
  });

  test('shows a preview image', async () => {
    const imageContents = '<svg><circle r="1" fill="black" /></svg>';
    render(
      <ImageInput
        value={imageContents}
        onChange={vi.fn()}
        buttonLabel="Upload"
        removeButtonLabel="Remove"
        normalizeParams={{ maxWidthPx: 300 }}
      />
    );
    const previewImage = await screen.findByRole('img', {
      name: 'Upload preview',
    });
    expect(previewImage).toHaveAttribute(
      'src',
      `data:image/svg+xml;base64,${Buffer.from(imageContents).toString(
        'base64'
      )}`
    );
  });

  test('when required, blocks form submission if no value given', async () => {
    const onChange = vi.fn();
    const onSubmit = vi.fn((e) => e.preventDefault());
    render(
      <form onSubmit={onSubmit}>
        <ImageInput
          onChange={onChange}
          buttonLabel="Upload"
          removeButtonLabel="Remove"
          required
          normalizeParams={{ maxWidthPx: 300 }}
        />
        <button type="submit">Submit</button>
      </form>
    );
    const submitButton = screen.getByRole('button', { name: 'Submit' });
    await userEvent.click(submitButton);
    expect(onSubmit).not.toHaveBeenCalled();
  });

  test('when required, does not block form submission if it has a value', async () => {
    const onChange = vi.fn();
    const onSubmit = vi.fn((e) => e.preventDefault());
    render(
      <form onSubmit={onSubmit}>
        <ImageInput
          value="<svg><circle r='1' fill='black' /></svg>"
          onChange={onChange}
          buttonLabel="Upload"
          removeButtonLabel="Remove"
          required
          normalizeParams={{ maxWidthPx: 300 }}
        />
        <button type="submit">Submit</button>
      </form>
    );
    const submitButton = screen.getByRole('button', { name: 'Submit' });
    await userEvent.click(submitButton);
    expect(onSubmit).toHaveBeenCalled();
  });

  describe('bitmap images', () => {
    const originalImageSrc = Object.getOwnPropertyDescriptor(
      global.Image.prototype,
      'src'
    );
    afterEach(() => {
      Object.defineProperty(global.Image.prototype, 'src', originalImageSrc!);
    });

    function mockLoadImage(dataUrl: string, width: number, height: number) {
      Object.defineProperty(global.Image.prototype, 'src', {
        set(src: string) {
          expect(src).toEqual(dataUrl);
          setImmediate(() => {
            this.width = width;
            this.height = height;
            this.dispatchEvent(new Event('load'));
          });
        },
      });
    }

    test.each(['png', 'jpeg'])(
      'converts %s images to SVG',
      async (imageType) => {
        const onChange = vi.fn();

        const imageContents = 'test image contents';
        const imageWidth = 50;
        const imageHeight = 100;
        const imageFile = new File([imageContents], `image.${imageType}`, {
          type: `image/${imageType}`,
        });
        const imageDataUrl = `data:image/${imageType};base64,${Buffer.from(
          imageContents
        ).toString('base64')}`;
        mockLoadImage(imageDataUrl, imageWidth, imageHeight);

        const normalizeParams: NormalizeParams = {
          maxWidthPx: imageWidth,
          maxHeightPx: imageHeight,
        };

        render(
          <ImageInput
            value={undefined}
            onChange={onChange}
            buttonLabel="Upload"
            removeButtonLabel="Remove"
            normalizeParams={normalizeParams}
          />
        );

        const input = screen.getByLabelText('Upload');
        await userEvent.upload(input, imageFile);
        await waitFor(() =>
          expect(onChange).toHaveBeenCalledWith(
            `<svg xmlns="http://www.w3.org/2000/svg" width="${imageWidth}" height="${imageHeight}" viewBox="0 0 ${imageWidth} ${imageHeight}">
    <image href="${imageDataUrl}" width="${imageWidth}" height="${imageHeight}"></image>
  </svg>`
          )
        );

        expect(normalizeImageToSvg).toHaveBeenCalledWith(
          imageFile,
          normalizeParams
        );
      }
    );

    test('unwraps bitmap images from SVGs', async () => {
      const onChange = vi.fn();

      const bitmapImageContents = 'test bitmap image contents';
      const bitmapImageDataUrl = `data:image/png;base64,${Buffer.from(
        bitmapImageContents
      ).toString('base64')}`;
      const imageWidth = 50;
      const imageHeight = 100;
      mockLoadImage(bitmapImageDataUrl, imageWidth, imageHeight);

      const svgImageContents = `<svg><image href="${bitmapImageDataUrl}" width="${imageWidth}" height="${imageHeight}"></image></svg>`;
      const svgImageFile = new File([svgImageContents], 'image.svg', {
        type: 'image/svg+xml',
      });

      const normalizeParams: NormalizeParams = {
        maxWidthPx: imageWidth,
        maxHeightPx: imageHeight,
      };
      render(
        <ImageInput
          value={undefined}
          onChange={onChange}
          buttonLabel="Upload"
          removeButtonLabel="Remove"
          normalizeParams={normalizeParams}
        />
      );

      await userEvent.upload(screen.getByLabelText('Upload'), svgImageFile);
      await waitFor(() =>
        expect(onChange)
          .toHaveBeenCalledWith(`<svg xmlns="http://www.w3.org/2000/svg" width="${imageWidth}" height="${imageHeight}" viewBox="0 0 ${imageWidth} ${imageHeight}">
    <image href="${bitmapImageDataUrl}" width="${imageWidth}" height="${imageHeight}"></image>
  </svg>`)
      );

      expect(normalizeImageToSvg).toHaveBeenCalledWith(
        svgImageFile,
        normalizeParams
      );
    });

    test('rejects images that are too narrow', async () => {
      const normalizeParams: NormalizeParams = {
        maxWidthPx: 300,
        minWidthPx: 100,
      };
      mockLoadImage(
        'data:image/png;base64,',
        normalizeParams.minWidthPx! - 1,
        100
      );
      render(
        <ImageInput
          value={undefined}
          onChange={vi.fn()}
          buttonLabel="Upload"
          removeButtonLabel="Remove"
          normalizeParams={normalizeParams}
        />
      );
      const input = screen.getByLabelText<HTMLInputElement>('Upload');
      await userEvent.upload(
        input,
        new File([''], 'image.png', { type: 'image/png' })
      );
      await waitFor(() => {
        expect(input.validationMessage).toEqual(
          'Image width (99px) is smaller than minimum (100px).'
        );
      });
    });

    test('rejects images that are too short', async () => {
      const normalizeParams: NormalizeParams = {
        maxHeightPx: 300,
        minHeightPx: 100,
      };
      mockLoadImage(
        'data:image/png;base64,',
        100,
        normalizeParams.minHeightPx! - 1
      );
      render(
        <ImageInput
          value={undefined}
          onChange={vi.fn()}
          buttonLabel="Upload"
          removeButtonLabel="Remove"
          normalizeParams={normalizeParams}
        />
      );
      const input = screen.getByLabelText<HTMLInputElement>('Upload');
      await userEvent.upload(
        input,
        new File([''], 'image.png', { type: 'image/png' })
      );
      await waitFor(() => {
        expect(input.validationMessage).toEqual(
          'Image height (99px) is smaller than minimum (100px).'
        );
      });
    });

    test('handles unexpected errors when loading images', async () => {
      const reportUnexpectedError = vi.fn();
      render(
        <ElectionDefinitionContextProvider
          api={createElectionDefinitionApi(() => createMockApiClient())}
          reportUnexpectedError={reportUnexpectedError}
        >
          <ImageInput
            value={undefined}
            onChange={vi.fn()}
            buttonLabel="Upload"
            removeButtonLabel="Remove"
            normalizeParams={{ maxWidthPx: 300 }}
          />
        </ElectionDefinitionContextProvider>
      );

      Object.defineProperty(HTMLImageElement.prototype, 'src', {
        set() {
          setImmediate(() => {
            this.dispatchEvent(new Event('error'));
          });
        },
      });
      const input = screen.getByLabelText<HTMLInputElement>('Upload');
      await userEvent.upload(
        input,
        new File([''], 'image.png', { type: 'image/png' })
      );
      await waitFor(() => {
        expect(input.validationMessage).toEqual(
          'Something went wrong. Please refresh the page and try again.'
        );
      });
      expect(reportUnexpectedError).toHaveBeenCalledWith(expect.anything(), {
        action: 'normalizeToSvg',
      });
    });
  });

  const validationTestCases = [
    {
      title: 'Non SVG tag',
      normalizeParams: { maxWidthPx: 300 },
      imageFile: new File(['<div></div>'], 'image.svg', {
        type: 'image/svg+xml',
      }),
      expectedMessage: 'This image is not a valid SVG.',
    },
    {
      title: 'SVG image without href',
      normalizeParams: { maxWidthPx: 300 },
      imageFile: new File(['<svg><image /></svg>'], 'image.svg', {
        type: 'image/svg+xml',
      }),
      expectedMessage: 'This image is not a valid SVG.',
    },
    {
      title: 'SVG with multiple images',
      normalizeParams: { maxWidthPx: 300 },
      imageFile: new File(
        ['<svg><image href="abc" /><image href="abc" /></svg>'],
        'image.svg',
        {
          type: 'image/svg+xml',
        }
      ),
      expectedMessage: 'This image is not a valid SVG.',
    },
    {
      title: 'Invalid mime type',
      normalizeParams: { maxWidthPx: 300 },
      imageFile: new File([''], 'image.gif', { type: 'image/gif' }),
      expectedMessage:
        'This image type is not supported. Please try uploading a file with one of the following extensions: .jpg, .jpeg, .png, .svg',
    },
  ];
  for (const {
    title,
    normalizeParams,
    imageFile,
    expectedMessage,
  } of validationTestCases) {
    test(`validation error: ${title}`, async () => {
      render(
        <ImageInput
          value={undefined}
          onChange={vi.fn()}
          buttonLabel="Upload"
          removeButtonLabel="Remove"
          normalizeParams={normalizeParams}
        />
      );
      const input = screen.getByLabelText<HTMLInputElement>('Upload');
      await userEvent.setup({ applyAccept: false }).upload(input, imageFile);
      await waitFor(() =>
        expect(input.validationMessage).toEqual(expectedMessage)
      );
    });
  }

  test('rejects images that are too large', async () => {
    const tooLargeFile = new File([''], 'image.png', { type: 'image/png' });
    vi.spyOn(tooLargeFile, 'size', 'get').mockReturnValue(6 * 1_000 * 1_000);
    render(
      <ImageInput
        value={undefined}
        onChange={vi.fn()}
        buttonLabel="Upload"
        removeButtonLabel="Remove"
        normalizeParams={{ maxWidthPx: 300 }}
      />
    );

    const input = screen.getByLabelText<HTMLInputElement>('Upload');
    await userEvent.upload(input, tooLargeFile);
    await waitFor(() => {
      expect(input.validationMessage).toEqual(
        'Image file size must be less than 5 MB'
      );
    });
  });

  test('allows removing the image', async () => {
    const onChange = vi.fn();
    render(
      <ImageInput
        value="test"
        onChange={onChange}
        buttonLabel="Upload"
        removeButtonLabel="Remove"
        normalizeParams={{ maxWidthPx: 300 }}
      />
    );
    const removeButton = screen.getByRole('button', { name: 'Remove' });
    await userEvent.click(removeButton);
    await waitFor(() => expect(onChange).toHaveBeenCalledWith(undefined));
  });
});

test('regression test #5967: does not crash when canceling an upload', () => {
  const onChange = vi.fn();
  render(
    <ImageInput
      value={undefined}
      onChange={onChange}
      buttonLabel="Upload"
      removeButtonLabel="Remove"
      required
      normalizeParams={{ maxWidthPx: 300 }}
    />
  );

  // Simulate a user canceling the file upload.
  // This is not a feature of `userEvent`: https://github.com/votingworks/vxsuite/pull/5976
  const input = screen.getByLabelText('Upload');
  fireEvent.change(input, { target: { files: null } });
});

const api = createElectionDefinitionApi(() => createMockApiClient());

function imageInputInContext(
  context: Pick<
    ElectionDefinitionContextProviderProps,
    'imageFileInputUnavailableMessage' | 'pickImageFile'
  >,
  { onChange = vi.fn(), disabled = false } = {}
): JSX.Element {
  return (
    <ElectionDefinitionContextProvider api={api} {...context}>
      <ImageInput
        value={undefined}
        onChange={onChange}
        buttonLabel="Upload"
        removeButtonLabel="Remove"
        disabled={disabled}
        normalizeParams={{ maxWidthPx: 300 }}
      />
    </ElectionDefinitionContextProvider>
  );
}

describe('ImageInput while image file input is unavailable', () => {
  test('is disabled with an explanation', () => {
    const unavailable = {
      imageFileInputUnavailableMessage: 'Insert a USB drive.',
    } as const;
    const { rerender } = render(imageInputInContext(unavailable));
    screen.getByText('Insert a USB drive.');
    const input = screen.getByLabelText('Upload');
    expect(input).toHaveAttribute('aria-disabled', 'true');
    expect(input).toHaveAccessibleDescription('Insert a USB drive.');
    expect(fireEvent.click(input)).toEqual(false);

    rerender(imageInputInContext(unavailable, { disabled: true }));
    expect(screen.queryByText('Insert a USB drive.')).not.toBeInTheDocument();
    expect(screen.getByLabelText('Upload')).toBeDisabled();

    rerender(imageInputInContext({}));
    expect(screen.queryByText('Insert a USB drive.')).not.toBeInTheDocument();
    expect(input).toBeEnabled();
    expect(input).not.toHaveAttribute('aria-disabled');
    expect(input).not.toHaveAccessibleDescription();
    expect(fireEvent.click(input)).toEqual(true);
  });

  test('still blocks form submission without a required image', async () => {
    const onSubmit = vi.fn((e) => e.preventDefault());
    render(
      <ElectionDefinitionContextProvider
        api={api}
        imageFileInputUnavailableMessage="Insert a USB drive."
      >
        <form onSubmit={onSubmit}>
          <ImageInput
            onChange={vi.fn()}
            buttonLabel="Upload"
            removeButtonLabel="Remove"
            required
            normalizeParams={{ maxWidthPx: 300 }}
          />
          <button type="submit">Submit</button>
        </form>
      </ElectionDefinitionContextProvider>
    );
    await userEvent.click(screen.getByRole('button', { name: 'Submit' }));
    expect(onSubmit).not.toHaveBeenCalled();
  });
});

describe('ImageInput with an app-supplied image picker', () => {
  function renderWithImagePicker(
    pickImageFile: PickImageFile,
    onChange = vi.fn()
  ): HTMLInputElement {
    render(imageInputInContext({ pickImageFile }, { onChange }));
    return screen.getByLabelText<HTMLInputElement>('Upload');
  }

  test('does not pick while image file input is unavailable', () => {
    const pickImageFile = vi.fn<PickImageFile>();
    render(
      imageInputInContext({
        imageFileInputUnavailableMessage: 'Insert a USB drive.',
        pickImageFile,
      })
    );
    expect(fireEvent.click(screen.getByLabelText('Upload'))).toEqual(false);
    expect(pickImageFile).not.toHaveBeenCalled();
  });

  test('uses the picked file instead of opening the native file dialog', async () => {
    const onChange = vi.fn();
    const pickImageFile = vi.fn<PickImageFile>().mockResolvedValue(
      ok(
        new File(['<svg><script>alert("unsafe")</script></svg>'], 'seal.svg', {
          type: 'image/svg+xml',
        })
      )
    );
    const input = renderWithImagePicker(pickImageFile, onChange);

    expect(fireEvent.click(input)).toEqual(false);
    await waitFor(() => expect(onChange).toHaveBeenCalledWith('<svg></svg>'));
    expect(pickImageFile).toHaveBeenCalledTimes(1);
  });

  test('does nothing when the picker is canceled', async () => {
    const onChange = vi.fn();
    const pickImageFile = vi.fn<PickImageFile>().mockResolvedValue(undefined);
    const input = renderWithImagePicker(pickImageFile, onChange);

    fireEvent.click(input);
    await waitFor(() => expect(pickImageFile).toHaveBeenCalledTimes(1));
    expect(onChange).not.toHaveBeenCalled();
    expect(input.validationMessage).toEqual('');
  });

  test.each<[ImageFileReadError, string]>([
    [{ type: 'file-not-on-usb-drive' }, 'The file must be on the USB drive.'],
    [{ type: 'file-too-large' }, 'Image file size must be less than 5 MB'],
    [{ type: 'file-unreadable' }, 'The image file could not be read.'],
  ])('shows an error when the picker fails with %o', async (error, message) => {
    const input = renderWithImagePicker(
      vi.fn<PickImageFile>().mockResolvedValue(err(error))
    );

    fireEvent.click(input);
    await waitFor(() => expect(input.validationMessage).toEqual(message));
  });
});
