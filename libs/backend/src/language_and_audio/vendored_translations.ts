import { z } from 'zod/v4';
import {
  safeParse,
  type NonEnglishLanguageCode,
  LanguageCode,
} from '@votingworks/types';

import vendoredTranslations from './vendored_translations.json' with { type: 'json' };

/**
 * Translations for one language, keyed by English text.
 */
export interface TranslationsByEnglishText {
  [englishText: string]: string;
}

/**
 * A mapping of language tags to translations of English text. Every supported
 * non-English language is present. Tags outside `LanguageCode` hold
 * translations for languages that are not yet supported.
 */
export type VendoredTranslations = Record<
  NonEnglishLanguageCode,
  TranslationsByEnglishText
> & { [languageTag: string]: TranslationsByEnglishText };

const TranslationsByEnglishTextSchema = z.record(z.string(), z.string());

const VendoredTranslationsSchema: z.ZodSchema<VendoredTranslations> = z
  .object({
    [LanguageCode.ARABIC]: TranslationsByEnglishTextSchema,
    [LanguageCode.BENGALI]: TranslationsByEnglishTextSchema,
    [LanguageCode.CHINESE_SIMPLIFIED]: TranslationsByEnglishTextSchema,
    [LanguageCode.CHINESE_TRADITIONAL]: TranslationsByEnglishTextSchema,
    [LanguageCode.SPANISH]: TranslationsByEnglishTextSchema,
  })
  .catchall(TranslationsByEnglishTextSchema);

/**
 * Parse the vendored translations from the JSON file.
 */
export function parseVendoredTranslations(): VendoredTranslations {
  return safeParse(
    VendoredTranslationsSchema,
    vendoredTranslations
  ).unsafeUnwrap();
}
