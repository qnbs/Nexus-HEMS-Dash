/** Liveness settings for the OCPP CSMS gateway. The heartbeat is always on; it cannot be disabled. */

export const OCPP_CSMS_DEFAULT_PING_INTERVAL_MS = 30_000;
export const OCPP_CSMS_DEFAULT_PROBE_TIMEOUT_MS = 5_000;

const MIN_PING_INTERVAL_SEC = 5;
const MAX_PING_INTERVAL_SEC = 300;
const MIN_TIMER_MS = 50;
const MAX_TIMER_MS = MAX_PING_INTERVAL_SEC * 1_000;

function clamp(value: number, min: number, max: number): number {
  return Math.min(Math.max(Math.floor(value), min), max);
}

/** Bounded timer for direct adapter construction; non-finite or non-positive values use the fallback. */
export function normalizeOcppCsmsTimerMs(value: number | undefined, fallback: number): number {
  if (value === undefined || !Number.isFinite(value) || value <= 0) return fallback;
  return clamp(value, MIN_TIMER_MS, MAX_TIMER_MS);
}

/** `OCPP_CSMS_PING_INTERVAL_SEC`, clamped to 5–300 s; unset or invalid values use 30 s. */
export function resolveOcppCsmsPingIntervalMs(env: NodeJS.ProcessEnv = process.env): number {
  const seconds = Number(env.OCPP_CSMS_PING_INTERVAL_SEC?.trim() || Number.NaN);
  if (!Number.isFinite(seconds) || seconds <= 0) return OCPP_CSMS_DEFAULT_PING_INTERVAL_MS;
  return clamp(seconds, MIN_PING_INTERVAL_SEC, MAX_PING_INTERVAL_SEC) * 1_000;
}
