import { Buffer } from 'node:buffer';
import sanitizeHtml from 'sanitize-html';
import {
  Button,
  Callout,
  FileInputButton,
  type FileInputButtonProps,
  styled,
} from '@votingworks/ui';
import {
  FILE_NOT_ON_USB_DRIVE_MESSAGE,
  type ImageFileReadError,
  MAX_IMAGE_FILE_BYTES,
} from '@votingworks/utils';
import { throwIllegalValue, unique } from '@votingworks/basics';
import {
  Fragment,
  useContext,
  useEffect,
  useId,
  useRef,
  useState,
  type ChangeEvent,
} from 'react';
import {
  type NormalizeParams,
  normalizeImageToSvg,
} from './image_normalization.ts';
import {
  ElectionDefinitionContext,
  type PickImageFile,
} from './election_definition_context.tsx';
import { ImageFileInputUnavailableNotice } from './image_file_input_unavailable_notice.tsx';

const IMAGE_FILE_TOO_LARGE_MESSAGE = `Image file size must be less than ${
  MAX_IMAGE_FILE_BYTES / 1_000 / 1_000
} MB`;

function pickImageFileErrorMessage(error: ImageFileReadError): string {
  switch (error.type) {
    case 'file-not-on-usb-drive':
      return FILE_NOT_ON_USB_DRIVE_MESSAGE;
    case 'file-too-large':
      return IMAGE_FILE_TOO_LARGE_MESSAGE;
    case 'file-unreadable':
      return 'The image file could not be read.';
    default: {
      throwIllegalValue(error, 'type');
    }
  }
}

export const IMAGE_MIME_TYPES_BY_EXTENSION: Readonly<Record<string, string>> = {
  svg: 'image/svg+xml',
  png: 'image/png',
  jpg: 'image/jpeg',
  jpeg: 'image/jpeg',
};

const ALLOWED_IMAGE_TYPES = unique(
  Object.values(IMAGE_MIME_TYPES_BY_EXTENSION)
);

// Based on https://github.com/cure53/DOMPurify/blob/main/src/tags.js
const ALLOWED_SVG_TAGS = [
  'svg',
  'a',
  'altglyph',
  'altglyphdef',
  'altglyphitem',
  'animatecolor',
  'animatemotion',
  'animatetransform',
  'circle',
  'clippath',
  'defs',
  'desc',
  'ellipse',
  'filter',
  'font',
  'g',
  'glyph',
  'glyphref',
  'hkern',
  'image',
  'line',
  'lineargradient',
  'marker',
  'mask',
  'metadata',
  'mpath',
  'path',
  'pattern',
  'polygon',
  'polyline',
  'radialgradient',
  'rect',
  'stop',
  'switch',
  'symbol',
  'text',
  'textpath',
  'title',
  'tref',
  'tspan',
  'view',
  'vkern',
];

// [TODO] Move to server-side.
function sanitizeSvg(svg: string): string {
  return sanitizeHtml(svg, {
    allowedTags: ALLOWED_SVG_TAGS,
    allowedAttributes: false,
    allowedSchemes: ['data'],
    parser: {
      lowerCaseTags: false,
      lowerCaseAttributeNames: false,
    },
  });
}

interface ImageInputButtonProps extends Pick<
  FileInputButtonProps,
  'disabled' | 'buttonProps' | 'children' | 'aria-describedby'
> {
  onChange: (svgImage: string) => void;
  onError: (error: Error) => void;
  required?: boolean;
  normalizeParams: NormalizeParams;
}

export function ImageInputButton({
  onChange,
  onError,
  normalizeParams,
  ...props
}: ImageInputButtonProps): JSX.Element {
  const inputRef = useRef<HTMLInputElement>(null);
  const electionDefinitionContext = useContext(ElectionDefinitionContext);
  const reportUnexpectedError =
    electionDefinitionContext?.reportUnexpectedError;
  const pickImageFile = electionDefinitionContext?.pickImageFile;

  function handleError(msg: string) {
    onError(new Error(msg));
    inputRef.current?.setCustomValidity(msg);
  }

  async function handleFile(file: File) {
    inputRef.current?.setCustomValidity('');

    if (file.size > MAX_IMAGE_FILE_BYTES) {
      return handleError(IMAGE_FILE_TOO_LARGE_MESSAGE);
    }

    const svgResult = await normalizeImageToSvg(file, normalizeParams);

    if (svgResult.isErr()) {
      const error = svgResult.err();

      switch (error.code) {
        case 'invalidSvg':
          return handleError('This image is not a valid SVG.');

        case 'belowMinHeight':
          return handleError(
            `Image height (${error.heightPx}px) is smaller than minimum ` +
              `(${normalizeParams.minHeightPx}px).`
          );

        case 'belowMinWidth':
          return handleError(
            `Image width (${error.widthPx}px) is smaller than minimum ` +
              `(${normalizeParams.minWidthPx}px).`
          );

        case 'unsupportedImageType':
          return handleError(
            'This image type is not supported. Please try uploading a file ' +
              'with one of the following extensions: .jpg, .jpeg, .png, .svg'
          );

        case 'unexpected': {
          reportUnexpectedError?.(error.error, { action: 'normalizeToSvg' });

          return handleError(
            'Something went wrong. Please refresh the page and try again.'
          );
        }

        default: {
          throwIllegalValue(error, 'code');
        }
      }
    }

    onChange(sanitizeSvg(svgResult.ok()));
  }

  async function handleChange(e: ChangeEvent<HTMLInputElement>) {
    const file = e.target.files?.[0];
    if (!file) {
      return;
    }
    await handleFile(file);
  }

  async function pickFile(pick: PickImageFile) {
    const result = await pick();
    if (!result) {
      return;
    }
    if (result.isErr()) {
      return handleError(pickImageFileErrorMessage(result.err()));
    }
    await handleFile(result.ok());
  }

  return (
    <FileInputButton
      {...props}
      ariaDisabled={Boolean(
        electionDefinitionContext?.imageFileInputUnavailableMessage
      )}
      accept={ALLOWED_IMAGE_TYPES.join(',')}
      onChange={handleChange}
      onClick={
        pickImageFile &&
        ((event) => {
          event.preventDefault();
          void pickFile(pickImageFile);
        })
      }
      innerRef={inputRef}
    />
  );
}

const StyledImageFileInputUnavailableNotice = styled(
  ImageFileInputUnavailableNotice
)`
  margin-bottom: 0.5rem;
`;

export interface ImageInputProps {
  value?: string;
  onChange: (value?: string) => void;
  buttonLabel: string;
  removeButtonLabel: string;
  disabled?: boolean;
  className?: string;
  required?: boolean;
  normalizeParams: NormalizeParams;
}

export function ImageInput({
  value,
  onChange,
  buttonLabel,
  removeButtonLabel,
  disabled,
  className,
  required,
  normalizeParams,
}: ImageInputProps): JSX.Element {
  const [error, setError] = useState<Error>();
  const electionDefinitionContext = useContext(ElectionDefinitionContext);
  const unavailableMessage = disabled
    ? undefined
    : electionDefinitionContext?.imageFileInputUnavailableMessage;
  const unavailableMessageId = useId();

  // Clear error if the parent component has stopped interacting with this one
  useEffect(() => {
    if (disabled) {
      setError(undefined);
    }
  }, [disabled]);

  function onError(e: Error) {
    setError(e);
  }

  function onSuccessfulImageUpload(newValue: string) {
    setError(undefined);
    onChange(newValue);
  }

  function onRemoveButtonClick() {
    // Prevent the button underlying <input> from also being clicked, which
    // would trigger a file selection dialog immediately after the remove button
    // is clicked.
    setTimeout(() => {
      onChange(undefined);
    }, 0);
  }

  return (
    <div className={className}>
      {value && (
        <img
          src={`data:image/svg+xml;base64,${Buffer.from(value).toString(
            'base64'
          )}`}
          alt="Upload preview"
          style={{ marginBottom: '0.5rem' }}
        />
      )}
      {error && (
        <Callout
          style={{ marginBottom: '0.5rem' }}
          icon="Warning"
          color="warning"
        >
          {error.message}
        </Callout>
      )}
      {value && !required ? (
        <Button
          onPress={onRemoveButtonClick}
          disabled={disabled}
          variant="danger"
          fill="outlined"
        >
          {removeButtonLabel}
        </Button>
      ) : (
        <Fragment>
          {unavailableMessage && (
            <StyledImageFileInputUnavailableNotice
              id={unavailableMessageId}
              message={unavailableMessage}
            />
          )}
          <ImageInputButton
            disabled={disabled}
            aria-describedby={
              unavailableMessage ? unavailableMessageId : undefined
            }
            onChange={onSuccessfulImageUpload}
            onError={onError}
            required={value ? false : required}
            normalizeParams={normalizeParams}
          >
            {buttonLabel}
          </ImageInputButton>
        </Fragment>
      )}
    </div>
  );
}
