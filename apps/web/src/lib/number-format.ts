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
    const text = formatter.format(value);
    // No “-0,00” for a small negative value.
    return /[1-9]/.test(text) ? text : text.replace('-', '');
  };

  return {
    /** A number with a fixed count of decimals. */
    num: (value: number, digits: number): string => format(value, digits),
    /** A measured power. The app shows it in kW with two decimals everywhere. */
    power: (watts: number): string => `${format(watts / 1000, 2)} kW`,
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

/** The locale for dates and numbers. German is the fallback, as for the texts. */
export function appLocale(language: string | undefined): 'de-DE' | 'en-US' {
  return language?.startsWith('en') ? 'en-US' : 'de-DE';
}

const german = createNumberFormat('de-DE');
const english = createNumberFormat('en-US');

/** Numbers, amounts and prices in the language of the app. */
export function numberFormat(language: string | undefined): NumberFormat {
  return appLocale(language) === 'en-US' ? english : german;
}
