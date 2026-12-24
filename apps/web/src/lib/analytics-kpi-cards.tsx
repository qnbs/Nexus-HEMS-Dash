import type { EnergyData } from '@nexus-hems/shared-types';
import type { TFunction } from 'i18next';
import {
  Battery,
  DollarSign,
  Gauge,
  Leaf,
  Shield,
  Sun,
  TrendingDown,
  TrendingUp,
} from 'lucide-react';
import type { AnalyticsDashboardMetrics } from './analytics-derived-metrics';
import type { NumberFormat } from './use-number-format';

export const buildAnalyticsKpiCards = (
  metrics: AnalyticsDashboardMetrics,
  energyData: EnergyData,
  t: TFunction,
  { money, num, price }: NumberFormat,
) => [
  {
    label: t('analytics.savingsToday'),
    value: money(metrics.savingsToday),
    icon: <DollarSign size={16} />,
    color: 'text-emerald-400',
    bg: 'bg-emerald-500/10',
    trend: metrics.savingsToday > 1 ? '+12%' : '–',
    trendUp: true,
  },
  {
    label: t('forecast.co2Saved'),
    value: `${num(metrics.co2Total, 1)} kg`,
    icon: <Leaf size={16} />,
    color: 'text-green-400',
    bg: 'bg-green-500/10',
    trend: '-380g/kWh',
    trendUp: true,
  },
  {
    label: t('analytics.selfConsumptionRate'),
    value: `${num(metrics.selfRate, 0)}%`,
    icon: <Sun size={16} />,
    color: 'text-yellow-400',
    bg: 'bg-yellow-500/10',
    trend: metrics.selfRate > 60 ? t('analytics.excellent') : t('analytics.moderate'),
    trendUp: metrics.selfRate > 50,
  },
  {
    label: t('analytics.autarky'),
    value: `${num(metrics.autarky, 0)}%`,
    icon: <Shield size={16} />,
    color: 'text-purple-400',
    bg: 'bg-purple-500/10',
    trend: metrics.autarky > 70 ? t('analytics.excellent') : t('analytics.needsImprovement'),
    trendUp: metrics.autarky > 50,
  },
  {
    label: t('analytics.gridImportCost'),
    value: money(metrics.gridCost),
    icon: <TrendingDown size={16} />,
    color: 'text-orange-400',
    bg: 'bg-orange-500/10',
    trend: price(energyData.priceCurrent),
    trendUp: false,
  },
  {
    label: t('analytics.feedInRevenueLabel'),
    value: money(metrics.feedInRevenue),
    icon: <TrendingUp size={16} />,
    color: 'text-cyan-400',
    bg: 'bg-cyan-500/10',
    trend: price(0.0811),
    trendUp: true,
  },
  {
    label: t('analytics.batteryEfficiency'),
    value: `${num(metrics.batteryRoundTrip, 1)}%`,
    icon: <Battery size={16} />,
    color: 'text-blue-400',
    bg: 'bg-blue-500/10',
    trend: t('analytics.roundTrip'),
    trendUp: metrics.batteryRoundTrip > 90,
  },
  {
    label: t('analytics.systemEfficiency'),
    value: `${num(metrics.systemEfficiency, 0)}%`,
    icon: <Gauge size={16} />,
    color: 'text-pink-400',
    bg: 'bg-pink-500/10',
    trend: `η ${num(metrics.inverterEfficiency, 1)}%`,
    trendUp: metrics.systemEfficiency > 85,
  },
];
