export type View48h = 'price' | 'renewable';
export type WindowCategory = 'optimal' | 'good' | 'acceptable';
export type SchedulePriority = 'high' | 'medium' | 'low';

export interface PriceSlot {
  time: string;
  price: number;
  pvForecast: number;
  renewable: number;
  isToday: boolean;
}

export interface HeatmapRow {
  /** Timestamp within the day of this row. */
  date: number;
  hours: number[];
}

export interface PriceBin {
  /** Lower limit of the price range in ct/kWh. */
  fromCents: number;
  /** Upper limit of the price range in ct/kWh. */
  toCents: number;
  count: number;
}

export interface ChargeWindow {
  start: string;
  end: string;
  avgPrice: number;
  savings: number;
  duration: number;
  category: WindowCategory;
  renewable: number;
}

export interface DeviceSchedule {
  device: string;
  icon: string;
  time: string;
  price: number;
  savings: number;
  priority: SchedulePriority;
}

export interface MonthlyDay {
  day: string;
  actual: number;
  optimized: number;
  savings: number;
}
