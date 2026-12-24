import { execFileSync } from 'node:child_process';
import { describe, expect, it } from 'vitest';
import { numberFormat } from '../lib/use-number-format';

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

  it('is used by every component instead of toFixed, which ignores the language', () => {
    const hits = execFileSync('grep', ['-rn', 'toFixed(', 'src/components', 'src/pages'], {
      encoding: 'utf8',
    })
      .split('\n')
      .filter((line) => line && !/stories|Number\(|tariffs\/data\/histogram/.test(line));
    expect(hits).toEqual([]);
  });
});
