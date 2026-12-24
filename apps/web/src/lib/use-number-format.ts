import { useTranslation } from 'react-i18next';

/** Numbers, amounts and prices in the language of the app. Without a language, English applies. */
export function numberFormat(language: string | undefined) {
  const locale = language?.startsWith('de') ? 'de-DE' : 'en-US';
  const num = (value: number, digits: number): string =>
    new Intl.NumberFormat(locale, {
      minimumFractionDigits: digits,
      maximumFractionDigits: digits,
    }).format(value);

  return {
    /** A number with a fixed count of decimals. */
    num,
    /** An amount in euros. */
    money: (euros: number, digits = 2): string =>
      new Intl.NumberFormat(locale, {
        style: 'currency',
        currency: 'EUR',
        minimumFractionDigits: digits,
        maximumFractionDigits: digits,
      }).format(euros),
    /** An energy price in cents, without its unit. */
    cents: (eurPerKwh: number): string => num(eurPerKwh * 100, 1),
    /** An energy price. The app shows it in cents everywhere. */
    price: (eurPerKwh: number): string => `${num(eurPerKwh * 100, 1)} ct/kWh`,
  };
}

export type NumberFormat = ReturnType<typeof numberFormat>;

export function useNumberFormat(): NumberFormat {
  const { i18n } = useTranslation();
  // Tests that replace the translation often leave out `i18n`.
  return numberFormat(i18n?.resolvedLanguage ?? i18n?.language);
}
