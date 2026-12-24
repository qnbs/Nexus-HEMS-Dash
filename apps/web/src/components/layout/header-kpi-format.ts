/**
 * @module header-kpi-format
 * Colour helpers for compact header KPI pills.
 */

/** Tailwind text color class for battery state-of-charge thresholds. */
export function batterySocTextClass(soc: number): string {
  if (soc > 50) return 'text-(--color-neon-green)';
  if (soc > 20) return 'text-amber-400';
  return 'text-red-400';
}

/** Tailwind text color class for grid import (positive) vs export (negative). */
export function gridPowerTextClass(gridPower: number): string {
  return gridPower >= 0 ? 'text-red-400' : 'text-(--color-neon-green)';
}
