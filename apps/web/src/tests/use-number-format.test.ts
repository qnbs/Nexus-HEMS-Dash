import { spawnSync } from 'node:child_process';
import { renderHook } from '@testing-library/react';
import { describe, expect, it, vi } from 'vitest';
import { numberFormat, useNumberFormat } from '../lib/use-number-format';

// The state of i18next after the English texts were loaded later than the German ones.
vi.mock('react-i18next', () => ({
  useTranslation: () => ({ i18n: { language: 'en', resolvedLanguage: 'de' } }),
}));

/** Intl puts a no-break space before the euro sign. */
const plain = (text: string): string => text.replaceAll('\u00a0', ' ');

describe('numberFormat', () => {
  it('writes German numbers with a comma', () => {
    const { cents, money, num, price } = numberFormat('de');
    expect(num(2.5, 1)).toBe('2,5');
    expect(num(1234, 0)).toBe('1.234');
    expect(plain(money(1.5))).toBe('1,50 €');
    expect(plain(money(80, 0))).toBe('80 €');
    expect(price(0.15)).toBe('15,0 ct/kWh');
    expect(cents(0.0825)).toBe('8,3');
  });

  it('writes English numbers with a point', () => {
    const { money, num, price } = numberFormat('en');
    expect(num(2.5, 1)).toBe('2.5');
    expect(money(1.5)).toBe('€1.50');
    expect(price(0.15)).toBe('15.0 ct/kWh');
  });

  it('falls back to German, as the texts do', () => {
    expect(numberFormat(undefined).num(2.5, 1)).toBe('2,5');
  });

  it('follows the chosen language, also when its texts were loaded later', () => {
    expect(renderHook(useNumberFormat).result.current.num(2.5, 1)).toBe('2.5');
  });

  it('is used by every component instead of toFixed, which ignores the language', () => {
    // grep ends with 1 when it finds nothing, and with 2 when it fails.
    const { status, stdout } = spawnSync(
      'grep',
      [
        '-rn',
        '--exclude=*.stories.tsx',
        'toFixed(',
        'src/components',
        'src/pages',
        'src/lib/optimizer.ts',
        'src/lib/predictive-ai.ts',
      ],
      { encoding: 'utf8' },
    );
    expect(status).toBeLessThan(2);
    expect(stdout).toBe('');
  });
});
