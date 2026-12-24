import type { PriceBin } from '../types';
import { PRICE_MAX, PRICE_MIN, PRICES } from './constants';

/** Price distribution histogram */
export const PRICE_BINS: PriceBin[] = (() => {
  const binCount = 10;
  const binWidth = (PRICE_MAX - PRICE_MIN) / binCount || 0.01;
  const bins: PriceBin[] = Array.from({ length: binCount }, (_, i) => ({
    fromCents: (PRICE_MIN + i * binWidth) * 100,
    toCents: (PRICE_MIN + (i + 1) * binWidth) * 100,
    count: 0,
  }));
  for (const p of PRICES) {
    const idx = Math.min(Math.floor((p - PRICE_MIN) / binWidth), binCount - 1);
    const bin = bins[idx];
    if (bin) bin.count++;
  }
  return bins;
})();
