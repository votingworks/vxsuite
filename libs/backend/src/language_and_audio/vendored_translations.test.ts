import { expect, test } from 'vitest';
import { iter } from '@votingworks/basics';
import { isLanguageCode, LanguageCode } from '@votingworks/types';
import {
  parseVendoredTranslations,
  type VendoredTranslations,
} from './vendored_translations.ts';

/**
 * Interpolation tags (`<1>`, `</1>`) are consumed by the `Trans` component. A
 * translation that drops or reorders them renders incorrectly.
 */
function interpolationTags(text: string): string[] {
  return text.match(/<\/?\d+>/g) ?? [];
}

/**
 * Counts sentence-ending punctuation, treating an ellipsis as a single mark and
 * accepting Latin, CJK, Arabic-script, Devanagari/Bengali, and Khmer
 * terminators. Used to detect translations that silently drop trailing
 * sentences.
 */
function sentenceCount(text: string): number {
  return (text.replace(/\.{2,}/g, '…').match(/[.!?。！？…؟۔।॥។៕]/g) ?? [])
    .length;
}

function eachTranslation(
  vendoredTranslations: VendoredTranslations
): Array<
  readonly [languageCode: string, englishText: string, translation: string]
> {
  return iter(Object.entries(vendoredTranslations))
    .flatMap(([languageCode, translations]) =>
      Object.entries(translations).map(
        ([englishText, translation]) =>
          [languageCode, englishText, translation] as const
      )
    )
    .toArray();
}

/**
 * Spanish is the reference key set. A language may vendor additional strings
 * that the reference set predates, but may not be missing any reference
 * strings, so that no language silently falls back to cloud translation for a
 * string the others vendor.
 */
test('every language covers the reference (Spanish) key set', () => {
  const vendoredTranslations = parseVendoredTranslations();
  const referenceKeys = Object.keys(vendoredTranslations[LanguageCode.SPANISH]);
  expect(referenceKeys.length).toBeGreaterThan(0);

  const languagesMissingReferenceKeys = Object.entries(vendoredTranslations)
    .map(([languageTag, translations]) => ({
      languageTag,
      missing: referenceKeys.filter((key) => !(key in translations)),
    }))
    .filter(({ missing }) => missing.length > 0);
  expect(languagesMissingReferenceKeys).toEqual([]);
});

test('retains languages that are not yet supported', () => {
  const unsupportedLanguageTags = Object.keys(
    parseVendoredTranslations()
  ).filter((languageTag) => !isLanguageCode(languageTag));
  expect(unsupportedLanguageTags).toEqual([
    'fil',
    'hi',
    'ja-JP',
    'km',
    'ko',
    'ru',
    'ur',
    'vi',
  ]);
});

test('interpolation tags match the English source', () => {
  for (const [languageCode, englishText, translation] of eachTranslation(
    parseVendoredTranslations()
  )) {
    expect(
      interpolationTags(translation),
      `${languageCode}: ${englishText}`
    ).toEqual(interpolationTags(englishText));
  }
});

test('translations do not drop trailing sentences', () => {
  for (const [languageCode, englishText, translation] of eachTranslation(
    parseVendoredTranslations()
  )) {
    expect(
      sentenceCount(translation),
      `${languageCode}: ${englishText}`
    ).toBeGreaterThanOrEqual(sentenceCount(englishText));
  }
});

test('translations have no leading numbering artifacts', () => {
  for (const [languageCode, englishText, translation] of eachTranslation(
    parseVendoredTranslations()
  )) {
    // A leading number is legitimate when it also appears in the English (list
    // numbering, percentages, dates that lead with the day). One that appears
    // from nowhere is an artifact.
    const leadingNumber = translation.match(/^\s*(\d+)/)?.[1];
    if (leadingNumber !== undefined) {
      expect(
        englishText.includes(leadingNumber),
        `${languageCode}: ${englishText}`
      ).toEqual(true);
    }
  }
});

test('translations have no doubled sentence-ending punctuation', () => {
  for (const [languageCode, englishText, translation] of eachTranslation(
    parseVendoredTranslations()
  )) {
    expect(
      /[。！？]{2,}/.test(translation),
      `${languageCode}: ${englishText}`
    ).toEqual(false);
  }
});
