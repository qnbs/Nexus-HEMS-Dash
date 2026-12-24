import {
  Area,
  CartesianGrid,
  Line,
  LineChart,
  ResponsiveContainer,
  Tooltip,
  XAxis,
  YAxis,
} from 'recharts';
import type { ForecastResult } from '../../lib/ml-forecast';
import { useNumberFormat } from '../../lib/use-number-format';

export interface MlForecastLineChartProps {
  forecastResult: ForecastResult;
}

/** Confidence-band line chart for ML forecast results. */
export const MlForecastLineChart = ({ forecastResult }: MlForecastLineChartProps) => {
  const { num, power } = useNumberFormat();
  const isPower = forecastResult.unit === 'kW';
  const show = (value: number) =>
    isPower ? power(value) : `${num(value, 2)} ${forecastResult.unit}`;
  return (
    <div className="h-48">
      <ResponsiveContainer width="100%" height="100%">
        {/* skipcq: JS-0415 - Recharts line/area chart exceeds JSX depth 4 by design */}
        <LineChart
          data={forecastResult.points.map((p) => ({
            time: `${new Date(p.timestamp).getHours()}:00`,
            value: p.value,
            lower: p.lower,
            upper: p.upper,
          }))}
        >
          <CartesianGrid strokeDasharray="3 3" stroke="var(--color-border)" opacity={0.3} />
          <XAxis dataKey="time" tick={{ fill: 'var(--color-muted)', fontSize: 10 }} />
          <YAxis
            tick={{ fill: 'var(--color-muted)', fontSize: 10 }}
            tickFormatter={(value: number) => (isPower ? num(value / 1000, 1) : num(value, 1))}
            unit={isPower ? ' kW' : ''}
          />
          <Tooltip
            formatter={(value) => show(Number(value))}
            contentStyle={{
              background: 'var(--color-surface-strong)',
              border: '1px solid var(--color-border)',
              color: 'var(--color-text)',
              borderRadius: 8,
              fontSize: 11,
            }}
          />
          <Area dataKey="upper" stroke="none" fill="var(--chart-4)" fillOpacity={0.1} />
          <Area dataKey="lower" stroke="none" fill="none" />
          <Line
            type="monotone"
            dataKey="value"
            stroke="var(--chart-4)"
            strokeWidth={2}
            dot={false}
          />
          <Line
            type="monotone"
            dataKey="upper"
            stroke="var(--chart-4)"
            strokeOpacity={0.4}
            strokeWidth={1}
            strokeDasharray="3 3"
            dot={false}
          />
          <Line
            type="monotone"
            dataKey="lower"
            stroke="var(--chart-4)"
            strokeOpacity={0.4}
            strokeWidth={1}
            strokeDasharray="3 3"
            dot={false}
          />
        </LineChart>
      </ResponsiveContainer>
    </div>
  );
};
