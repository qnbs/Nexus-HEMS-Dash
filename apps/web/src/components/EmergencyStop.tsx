/**
 * EmergencyStop — Global red emergency stop button
 *
 * When pressed, immediately:
 *   1. Destroys all active adapters
 *   2. Opens all circuit breakers
 *   3. Logs the emergency stop event to IndexedDB
 *   4. Shows a full-screen confirmation overlay
 *
 * It ends control from this browser. It sends no command, so devices keep their last setting.
 */

import * as Dialog from '@radix-ui/react-dialog';
import { OctagonX, RotateCcw, ShieldAlert } from 'lucide-react';
import { useState } from 'react';
import { useTranslation } from 'react-i18next';
import { logCommandAudit } from '../core/command-safety';
import type { AdapterId } from '../core/useEnergyStore';
import { useEnergyStoreBase } from '../core/useEnergyStore';
import { metricsCollector } from '../lib/metrics';

interface EmergencyStopProps {
  circuitBreakers?: Map<string, { forceOpen: () => void }>;
  disabled?: boolean;
  /** Smaller button for the action bar. A phone shows only its icon. */
  compact?: boolean;
}

const TRIGGER =
  'focus-ring group flex items-center gap-2 rounded-xl border border-red-500/30 bg-red-600 font-bold text-sm text-white transition-all hover:bg-red-700 disabled:cursor-not-allowed disabled:opacity-50';

export function EmergencyStop({
  circuitBreakers,
  disabled = false,
  compact = false,
}: EmergencyStopProps) {
  const { t } = useTranslation();
  const [isActive, setIsActive] = useState(false);
  const [showConfirm, setShowConfirm] = useState(false);

  const executeEmergencyStop = async () => {
    setIsActive(true);
    setShowConfirm(false);

    // 1. Prometheus metric for emergency stop
    metricsCollector.recordEmergencyStop();

    // 2. Log the emergency stop event
    await logCommandAudit({
      timestamp: Date.now(),
      commandType: 'SET_GRID_LIMIT',
      value: 'EMERGENCY_STOP',
      status: 'emergency_stop',
    });

    // 3. Destroy all adapters
    const { adapters } = useEnergyStoreBase.getState();
    const entries = Object.entries(adapters) as [AdapterId, (typeof adapters)[AdapterId]][];
    for (const [, entry] of entries) {
      if (entry.enabled) {
        try {
          entry.adapter.destroy();
        } catch {
          // Force destroy even on error
        }
      }
    }

    // 4. Force-open all circuit breakers
    if (circuitBreakers) {
      for (const [, cb] of circuitBreakers) {
        cb.forceOpen();
      }
    }

    // 5. Set all adapter statuses to disconnected
    const { setAdapterStatus } = useEnergyStoreBase.getState();
    for (const [id] of entries) {
      setAdapterStatus(id, 'disconnected', 'Emergency stop activated');
    }
  };

  const resetSystem = () => {
    setIsActive(false);
    // System will reconnect via normal adapter bridge lifecycle on next mount
    window.location.reload();
  };

  return (
    <>
      {/* Emergency Stop Trigger Button */}
      <button
        onClick={() => setShowConfirm(true)}
        disabled={disabled}
        className={`${TRIGGER} ${compact ? 'px-3 py-2' : 'px-4 py-2 shadow-lg shadow-red-600/40 hover:scale-105 active:scale-95 disabled:hover:scale-100'}`}
        aria-label={t('safety.emergencyStop')}
        title={t('safety.emergencyStop')}
        type="button"
      >
        <OctagonX
          className="h-5 w-5 text-white transition-transform group-hover:rotate-12"
          aria-hidden="true"
        />
        <span className={compact ? 'sr-only sm:not-sr-only' : undefined}>
          {t('safety.emergencyStopShort')}
        </span>
      </button>

      {/* Confirmation Dialog */}
      <Dialog.Root open={showConfirm} onOpenChange={setShowConfirm}>
        <Dialog.Portal>
          <Dialog.Overlay className="data-[state=closed]:fade-out-0 data-[state=open]:fade-in-0 fixed inset-0 z-modal-backdrop bg-black/80 backdrop-blur-sm data-[state=closed]:animate-out data-[state=open]:animate-in" />
          <Dialog.Content
            className="fixed top-1/2 left-1/2 z-modal max-h-[90dvh] w-[calc(100%-2rem)] max-w-md -translate-x-1/2 -translate-y-1/2 overflow-y-auto rounded-2xl border-2 border-red-500/50 bg-red-950/90 p-6 shadow-2xl backdrop-blur-xl"
            aria-describedby="emergency-stop-desc"
            aria-labelledby="emergency-stop-title"
          >
            <div className="flex items-start gap-4">
              <div className="flex h-12 w-12 shrink-0 items-center justify-center rounded-xl bg-red-500/30">
                <ShieldAlert className="h-7 w-7 text-red-400" aria-hidden="true" />
              </div>
              <div className="flex-1">
                <Dialog.Title id="emergency-stop-title" className="font-bold text-lg text-red-100">
                  {t('safety.emergencyStopTitle')}
                </Dialog.Title>
                <Dialog.Description
                  className="mt-2 text-red-200/80 text-sm"
                  id="emergency-stop-desc"
                >
                  {t('safety.emergencyStopDesc')}
                </Dialog.Description>
              </div>
            </div>

            <div className="mt-6 flex justify-end gap-3">
              <Dialog.Close asChild>
                <button
                  className="focus-ring rounded-xl px-4 py-2 font-medium text-red-200 text-sm transition-colors hover:bg-red-900/50"
                  type="button"
                >
                  {t('common.cancel')}
                </button>
              </Dialog.Close>
              <button
                onClick={() => void executeEmergencyStop()}
                className="focus-ring animate-pulse rounded-xl bg-red-600 px-6 py-2 font-bold text-sm text-white shadow-lg shadow-red-600/50 transition-all hover:bg-red-700"
                type="button"
              >
                {t('safety.confirmEmergencyStop')}
              </button>
            </div>
          </Dialog.Content>
        </Dialog.Portal>
      </Dialog.Root>

      {/* Active Emergency Stop Overlay */}
      <Dialog.Root open={isActive}>
        <Dialog.Portal>
          <Dialog.Content
            className="fixed inset-0 z-priority flex items-center justify-center bg-red-950/95 backdrop-blur-md"
            role="alertdialog"
          >
            <div className="flex max-w-lg flex-col items-center gap-6 p-8 text-center">
              <div className="flex h-24 w-24 items-center justify-center rounded-full border-4 border-red-500 bg-red-600/20">
                <ShieldAlert className="h-14 w-14 text-red-400" aria-hidden="true" />
              </div>
              <Dialog.Title className="font-bold text-3xl text-red-100">
                {t('safety.emergencyActive')}
              </Dialog.Title>
              <Dialog.Description className="text-red-200/80">
                {t('safety.emergencyActiveDesc')}
              </Dialog.Description>
              <button
                onClick={resetSystem}
                className="focus-ring mt-4 flex items-center gap-2 rounded-xl border border-red-500/50 bg-red-900/50 px-6 py-3 font-medium text-red-100 transition-colors hover:bg-red-800/50"
                type="button"
              >
                <RotateCcw className="h-5 w-5" aria-hidden="true" />
                {t('safety.resetSystem')}
              </button>
            </div>
          </Dialog.Content>
        </Dialog.Portal>
      </Dialog.Root>
    </>
  );
}
