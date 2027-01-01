import { beforeEach, describe, expect, test } from 'vitest';
import type { UiStringsPackage } from '@votingworks/types';
import { H1 } from '../index.ts';
import {
  act,
  render as renderWithoutContext,
  screen,
  waitFor,
} from '../../test/react_testing_library.tsx';
import {
  TEST_UI_STRING_TRANSLATIONS,
  testUiStrings,
} from '../../test/test_ui_strings.tsx';
import { newTestContext } from '../../test/test_context.tsx';
import { sanitizeRichText, UiRichTextString, UiString } from './ui_string.tsx';
import { UiStringAudioDataAttributeName } from './with_audio.tsx';

describe('UiString', () => {
  const { getLanguageContext, mockApiClient, render } = newTestContext();
  beforeEach(() => {
    mockApiClient.getAvailableLanguages.mockResolvedValue(['en', 'es-US']);

    mockApiClient.getUiStrings.mockImplementation(({ languageCode }) =>
      Promise.resolve(TEST_UI_STRING_TRANSLATIONS[languageCode] || null)
    );
  });
  test('renders without UiStringContext', () => {
    renderWithoutContext(<H1>{testUiStrings.numPlanets(9)}</H1>);
    screen.getByRole('heading', {
      name: '[Untranslated] There are 9 planets.',
    });
  });

  test('renders translation for current language', async () => {
    render(<H1>{testUiStrings.numPlanets(9)}</H1>);
    await screen.findByRole('heading', { name: 'There are 9 planets.' });

    act(() => getLanguageContext()?.setLanguage('es-US'));
    await screen.findByRole('heading', { name: 'Hay 9 planetas.' });
  });

  test('renders plural variations based on `pluralCount` prop', async () => {
    render(<H1>{testUiStrings.numPlanets(1)}</H1>);
    await screen.findByRole('heading', { name: 'There is only 1 planet.' });
  });

  test('renders deeply nested translations', async () => {
    const { rerender } = render(<H1>{testUiStrings.planetName('planet1')}</H1>);
    await screen.findByRole('heading', { name: 'Mercury' });

    rerender(<H1>{testUiStrings.planetName('planet9')}</H1>);
    await screen.findByRole('heading', { name: 'Pluto' });
  });

  test('renders within optional element type override', async () => {
    render(
      <UiString as="h1" uiStringKey="planetName" uiStringSubKey="planet9">
        Fallback text
      </UiString>
    );

    await screen.findByRole('heading', { name: 'Pluto' });
  });

  test('renders with audio data attributes', async () => {
    const { I18N_KEY, LANGUAGE_CODE } = UiStringAudioDataAttributeName;

    render(
      <UiString as="h1" uiStringKey="planetName" uiStringSubKey="planet9">
        Fallback text
      </UiString>
    );

    const pluto = await screen.findByRole('heading', { name: 'Pluto' });
    const container = pluto.parentElement;
    expect(container).toHaveAttribute(I18N_KEY, 'planetName.planet9');
    expect(container).toHaveAttribute(LANGUAGE_CODE, 'en');
  });
});

describe('UiRichTextString', () => {
  const testRichTextStringTranslations: UiStringsPackage = {
    en: {
      richText: {
        bold: 'This is <strong>bold</strong>',
        italic: 'This is <em>italic</em>',
      },
      image: 'This has an image <img src="data:image/png;base64,AAAA">',
    },
    'es-US': {
      richText: {
        bold: 'Esto es <strong>negrita</strong>',
        italic: 'Esto es <em>cursiva</em>',
      },
      image: 'Esto tiene una imagen <img src="data:image/png;base64,AAAA">',
    },
  };

  const testRichTextStrings = {
    richText: (format: 'bold' | 'italic') => (
      <UiRichTextString uiStringKey="richText" uiStringSubKey={format}>
        {`[Untranslated] ${
          format === 'bold'
            ? 'This is <strong>bold</strong>'
            : 'This is <em>italic</em>'
        }`}
      </UiRichTextString>
    ),
    image: () => (
      <UiRichTextString uiStringKey="image">
        {
          '[Untranslated] This has an image <img src="data:image/png;base64,AAAA">'
        }
      </UiRichTextString>
    ),
  } as const;

  const { getLanguageContext, mockApiClient, render } = newTestContext();

  beforeEach(() => {
    mockApiClient.getAvailableLanguages.mockResolvedValue(['en', 'es-US']);

    mockApiClient.getUiStrings.mockImplementation(({ languageCode }) =>
      Promise.resolve(testRichTextStringTranslations[languageCode] || null)
    );
  });

  test('renders without UiStringContext', () => {
    const { container } = renderWithoutContext(
      testRichTextStrings.richText('bold')
    );
    expect(container.firstElementChild?.innerHTML).toEqual(
      '<div>[Untranslated] This is <strong>bold</strong></div>'
    );
  });

  test('renders translation for current language', async () => {
    const { container } = render(testRichTextStrings.image());
    await screen.findByText(/^This has an image/);
    expect(container.firstElementChild?.innerHTML).toEqual(
      '<div>This has an image <img src="data:image/png;base64,AAAA"></div>'
    );

    act(() => getLanguageContext()?.setLanguage('es-US'));
    await waitFor(() => screen.findByText(/Esto tiene una imagen/));
    expect(container.firstElementChild?.innerHTML).toEqual(
      '<div>Esto tiene una imagen <img src="data:image/png;base64,AAAA"></div>'
    );
  });

  test('renders deeply nested translations', async () => {
    const { container } = render(testRichTextStrings.richText('italic'));
    await screen.findByText(/This is/);
    expect(container.firstElementChild?.innerHTML).toEqual(
      '<div>This is <em>italic</em></div>'
    );
  });

  test('renders with audio data attributes', async () => {
    const { I18N_KEY, LANGUAGE_CODE } = UiStringAudioDataAttributeName;
    const { container } = render(testRichTextStrings.richText('bold'));
    await screen.findByText(/This is/);
    expect(container.firstElementChild).toHaveAttribute(
      I18N_KEY,
      'richText.bold'
    );
    expect(container.firstElementChild).toHaveAttribute(LANGUAGE_CODE, 'en');
  });

  test('falls back to children if key not found', async () => {
    render(
      <UiRichTextString uiStringKey="missingKey">
        fall back text
      </UiRichTextString>
    );
    await screen.findByText('fall back text');
  });
});

test('sanitizeRichText allows data URLs for images only', () => {
  expect(
    sanitizeRichText(
      '<img src="data:image/png;base64,AAAA"><a href="data:text/html,hello">link</a>'
    )
  ).toEqual('<img src="data:image/png;base64,AAAA" /><a>link</a>');
});

test('sanitizeRichText drops non-image/non-data img tags and strips link attributes', () => {
  expect(
    sanitizeRichText(
      '<p onclick="alert(1)">Hello</p>' +
        '<img src="//example.com/x" onerror="alert(2)">' +
        '<img src="https://example.com/x">' +
        '<img src="/auth/logout">' +
        '<img src="x" onerror="alert(3)">' +
        '<img src="data:text/html,hello">' +
        '<img />' +
        '<a href="//example.com">link1</a>' +
        '<a href="/auth/logout" target="_top">link2</a>' +
        '<script>alert(4)</script>'
    )
  ).toEqual('<p>Hello</p><a>link1</a><a>link2</a>');
});

test('sanitizeRichText preserves table spans, ordered list numbering, and image sizing', () => {
  expect(
    sanitizeRichText(
      '<ol start="3" type="a"><li>Item</li></ol>' +
        '<table><tbody><tr><th colspan="2" onclick="alert(1)">Header</th></tr>' +
        '<tr><td rowspan="2" style="color:red">Cell</td></tr></tbody></table>' +
        '<img src="data:image/png;base64,AAAA" alt="Seal" title="County" width="50" height="40" onerror="alert(1)">'
    )
  ).toEqual(
    '<ol start="3" type="a"><li>Item</li></ol>' +
      '<table><tbody><tr><th colspan="2">Header</th></tr>' +
      '<tr><td rowspan="2">Cell</td></tr></tbody></table>' +
      '<img src="data:image/png;base64,AAAA" alt="Seal" title="County" width="50" height="40" />'
  );
});
