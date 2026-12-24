import { describe, expect, it } from 'vitest';
import {
  batterySocTextClass,
  formatHeaderPower,
  gridPowerTextClass,
} from '../components/layout/header-kpi-format';
import { numberFormat } from '../lib/use-number-format';

const { num } = numberFormat('en');

describe('header-kpi-format', () => {
  it('formats sub-kilowatt values in watts', () => {
    expect(formatHeaderPower(850, num)).toBe('850 W');
    expect(formatHeaderPower(-420, num)).toBe('420 W');
  });

  it('formats kilowatt values with one decimal', () => {
    expect(formatHeaderPower(1420, num)).toBe('1.4 kW');
    expect(formatHeaderPower(1420, numberFormat('de').num)).toBe('1,4 kW');
    expect(formatHeaderPower(-7850, num)).toBe('7.9 kW');
  });

  it('maps battery SoC to threshold color classes', () => {
    expect(batterySocTextClass(72)).toBe('text-(--color-neon-green)');
    expect(batterySocTextClass(35)).toBe('text-amber-400');
    expect(batterySocTextClass(12)).toBe('text-red-400');
  });

  it('maps grid import vs export to color classes', () => {
    expect(gridPowerTextClass(1200)).toBe('text-red-400');
    expect(gridPowerTextClass(-900)).toBe('text-(--color-neon-green)');
    expect(gridPowerTextClass(0)).toBe('text-red-400');
  });
});
