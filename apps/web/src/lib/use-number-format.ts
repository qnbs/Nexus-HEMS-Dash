import { useTranslation } from 'react-i18next';
import { appLocale, type NumberFormat, numberFormat } from './number-format';

export { type NumberFormat, numberFormat };

const english = numberFormat('en');

export function useNumberFormat(): NumberFormat {
  const { i18n } = useTranslation();
  // Not `resolvedLanguage`: it stays German when the English texts were loaded later.
  // Only tests that replace the translation leave out `i18n`.
  return i18n ? numberFormat(i18n.language) : english;
}

/** The locale to format dates with, in the language of the app. */
export function useAppLocale(): string {
  const { i18n } = useTranslation();
  return appLocale(i18n ? i18n.language : 'en');
}
