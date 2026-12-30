// Shared types for the Historical Analytics page and its extracted components.

export type TimeRange = '24h' | '7d' | '30d' | '90d' | '365d';

/** A single merged energy sample. */
export interface EnergySample {
  timestamp: number;
  pvPower: number;
  gridPower: number;
  batteryPower: number;
  houseLoad: number;
  batterySoC: number;
}

/** A sample as plotted on the history charts, with its axis label. */
export interface TimeSeriesPoint extends EnergySample {
  time: string;
}

/** A row of the AI-forecast accuracy comparison chart. */
export interface ForecastAccuracyRow {
  timestamp: number;
  label: string;
  r2: number;
  mape: number;
  model: string;
  synced: boolean;
}
