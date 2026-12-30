import { FlaskConical, SlidersHorizontal, TrendingUp, TriangleAlert, Zap } from 'lucide-react';
import { motion } from 'motion/react';
import { useEffect, useState } from 'react';
import { useTranslation } from 'react-i18next';

import { useAIWorker } from '../core/useAIWorker';
import { resolveConnectionPresentation } from '../lib/adapter-mode';
import { useAppStoreShallow } from '../store';
import type { EnergyDataFull, OptimizerRecommendation } from '../workers/worker-types';

const severityStyles = {
  positive: 'border-emerald-400/35 bg-emerald-400/10 text-(--color-text)',
  warning: 'border-orange-400/35 bg-orange-400/10 text-(--color-text)',
  critical: 'border-red-400/35 bg-red-400/10 text-(--color-text)',
  neutral: 'border-sky-400/30 bg-sky-400/10 text-(--color-text)',
} as const;

const severityIcons = {
  positive: TrendingUp,
  warning: SlidersHorizontal,
  critical: TriangleAlert,
  neutral: Zap,
} as const;

export function AIOptimizerPanel() {
  const { t, i18n } = useTranslation();
  const { language } = i18n;
  const { energyData, settings, connected, adapterMode } = useAppStoreShallow((state) => ({
    energyData: state.energyData,
    settings: state.settings,
    connected: state.connected,
    adapterMode: state.adapterMode,
  }));
  const aiWorker = useAIWorker();
  const [recommendations, setRecommendations] = useState<OptimizerRecommendation[]>([]);
  const isLiveConnected = resolveConnectionPresentation(connected, adapterMode) === 'connected';
  const batteryMaxSoC = settings.systemConfig?.battery.maxSoCPercent;

  useEffect(() => {
    let cancelled = false;
    const input: EnergyDataFull = { ...energyData };
    aiWorker
      .computeRecommendations(input, {
        chargeThreshold: settings.chargeThreshold,
        maxGridImportKw: settings.maxGridImportKw,
        language,
        ...(batteryMaxSoC !== undefined ? { batteryMaxSoC } : {}),
      })
      .then((recs) => {
        if (!cancelled) setRecommendations(recs);
      });
    return () => {
      cancelled = true;
    };
  }, [
    aiWorker,
    energyData,
    settings.chargeThreshold,
    settings.maxGridImportKw,
    batteryMaxSoC,
    language,
  ]);

  return (
    <div className="glass-panel grid gap-3 p-4 sm:gap-4 sm:p-5">
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div className="min-w-0">
          <p className="eyebrow">{t('recommendations.panelEyebrow')}</p>
          <h3 className="fluid-text-lg mt-2 font-semibold text-(--color-text)">
            {t('recommendations.panelSubtitle')}
          </h3>
        </div>
        <div className="flex shrink-0 flex-wrap items-center gap-2">
          <span className="inline-flex items-center gap-1.5 rounded-full border border-(--color-border) bg-white/5 px-2.5 py-1 font-semibold text-(--color-primary) text-xs uppercase tracking-[0.16em]">
            <SlidersHorizontal className="h-3.5 w-3.5" aria-hidden="true" />
            {t('recommendations.sourceRule')}
          </span>
          <span className="inline-flex items-center gap-1.5 rounded-full border border-(--color-border) bg-white/5 px-2.5 py-1 font-semibold text-(--color-muted) text-xs uppercase tracking-[0.16em]">
            {!isLiveConnected && <FlaskConical className="h-3.5 w-3.5" aria-hidden="true" />}
            {isLiveConnected ? t('common.live') : t('recommendations.dataSimulation')}
          </span>
        </div>
      </div>

      <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
        {recommendations.map((recommendation, index) => {
          const Icon = severityIcons[recommendation.severity];

          return (
            <motion.article
              key={recommendation.id}
              initial={{ opacity: 0, y: 16 }}
              animate={{ opacity: 1, y: 0 }}
              transition={{ delay: index * 0.06, duration: 0.3 }}
              className={`rounded-2xl border p-3 sm:rounded-3xl sm:p-4 ${severityStyles[recommendation.severity]}`}
            >
              <div className="flex items-start justify-between gap-3">
                <div className="min-w-0">
                  <p className="font-semibold text-xs uppercase tracking-[0.14em] opacity-80">
                    {t(recommendation.titleKey)}
                  </p>
                  <h4 className="fluid-text-base mt-2 font-semibold">
                    {t(recommendation.descriptionKey)}
                  </h4>
                </div>
                <Icon className="h-5 w-5 shrink-0" aria-hidden="true" />
              </div>
              <p className="mt-4 font-medium text-sm opacity-80">{recommendation.value}</p>
            </motion.article>
          );
        })}
      </div>
    </div>
  );
}
