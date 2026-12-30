import { useTranslation } from 'react-i18next';
import type { PredictiveRecommendation } from '../../../lib/predictive-ai';
import { useNumberFormat } from '../../../lib/use-number-format';
import type { OptimizerRecommendation } from '../../../types';

interface ConfirmStepProps {
  /** Whether "Apply" sends the suggested action to a device. */
  sendsCommand: boolean;
  aiRecommendation: PredictiveRecommendation | null;
  recommendations: OptimizerRecommendation[];
}

/** Wizard step 3 — summary of the plan and what "Apply" will do. */
export function OptimizationConfirmStep({
  sendsCommand,
  aiRecommendation,
  recommendations,
}: ConfirmStepProps) {
  const { money } = useNumberFormat();
  const { t } = useTranslation();

  return (
    <div className="flex flex-col gap-5">
      <h2 className="fluid-text-xl font-semibold">{t('optimizationWizard.confirmTitle')}</h2>

      <p className="text-(--color-muted) text-sm">
        {sendsCommand && aiRecommendation
          ? t('optimizationWizard.applyHint', {
              action: t(`optimizationWizard.action_${aiRecommendation.action}`),
            })
          : t('optimizationWizard.nothingToSend')}
      </p>

      <div className="glass-panel divide-y divide-(--color-border)/30 rounded-2xl">
        {aiRecommendation && (
          <div className="flex items-center justify-between px-5 py-3">
            <span className="text-sm">
              {t(`optimizationWizard.action_${aiRecommendation.action}`)}
            </span>
            <span className="rounded-full bg-emerald-500/15 px-2.5 py-0.5 font-medium text-emerald-400 text-xs">
              {Math.round(aiRecommendation.confidence * 100)}% {t('optimizationWizard.confidence')}
            </span>
          </div>
        )}
        {recommendations.slice(0, 4).map((rec) => (
          <div key={rec.id} className="flex items-center justify-between px-5 py-3">
            <span className="text-sm">{t(rec.titleKey)}</span>
            <span className="font-semibold text-(--color-primary) text-xs tabular-nums">
              {rec.value}
            </span>
          </div>
        ))}
      </div>

      {aiRecommendation && (
        <p className="text-center text-(--color-muted) text-xs">
          {t('optimizationWizard.estSavings')}:{' '}
          <strong className="text-(--color-primary)">
            {money(aiRecommendation.estimatedSavings)}
          </strong>
        </p>
      )}
    </div>
  );
}
