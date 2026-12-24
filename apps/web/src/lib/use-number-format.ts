import { useTranslation } from 'react-i18next';

function createNumberFormat(locale: string) {
  // Creating an Intl formatter is slow, and live values use them all the time.
  const formatters = new Map<string, Intl.NumberFormat>();
  const format = (value: number, digits: number, options?: Intl.NumberFormatOptions): string => {
    const key = `${options?.currency ?? ''}${digits}`;
    let formatter = formatters.get(key);
    if (!formatter) {
      formatter = new Intl.NumberFormat(locale, {
        ...options,
        minimumFractionDigits: digits,
        maximumFractionDigits: digits,
      });
      formatters.set(key, formatter);
    }
    return formatter.format(value);
  };

  return {
    /** A number with a fixed count of decimals. */
    num: (value: number, digits: number): string => format(value, digits),
    /** An amount in euros. */
    money: (euros: number, digits = 2): string =>
      format(euros, digits, { style: 'currency', currency: 'EUR' }),
    /** An energy price in cents, without its unit. */
    cents: (eurPerKwh: number): string => format(eurPerKwh * 100, 1),
    /** An energy price. The app shows it in cents everywhere. */
    price: (eurPerKwh: number): string => `${format(eurPerKwh * 100, 1)} ct/kWh`,
  };
}

export type NumberFormat = ReturnType<typeof createNumberFormat>;

const german = createNumberFormat('de-DE');
const english = createNumberFormat('en-US');

/** Numbers, amounts and prices in the language of the app. German is the fallback, as for the texts. */
export function numberFormat(language: string | undefined): NumberFormat {
  return language?.startsWith('en') ? english : german;
}

export function useNumberFormat(): NumberFormat {
  const { i18n } = useTranslation();
  // Not `resolvedLanguage`: it stays German when the English texts were loaded later.
  // Only tests that replace the translation leave out `i18n`.
  return i18n ? numberFormat(i18n.language) : english;
}
