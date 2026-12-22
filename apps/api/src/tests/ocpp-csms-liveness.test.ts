import { describe, expect, it } from 'vitest';
import {
  normalizeOcppCsmsTimerMs,
  resolveOcppCsmsPingIntervalMs,
} from '../config/ocpp-csms-liveness.js';

describe('resolveOcppCsmsPingIntervalMs', () => {
  it.each([
    [undefined, 30_000],
    ['', 30_000],
    ['abc', 30_000],
    ['0', 30_000],
    ['-5', 30_000],
    ['Infinity', 30_000],
    ['1', 5_000],
    [' 60 ', 60_000],
    ['99999', 300_000],
  ])('resolves %j to %i ms', (raw, expected) => {
    expect(resolveOcppCsmsPingIntervalMs({ OCPP_CSMS_PING_INTERVAL_SEC: raw })).toBe(expected);
  });
});

describe('normalizeOcppCsmsTimerMs', () => {
  it.each([
    [undefined, 7_000],
    [Number.NaN, 7_000],
    [Number.POSITIVE_INFINITY, 7_000],
    [0, 7_000],
    [1, 50],
    [250.9, 250],
    [2 ** 40, 300_000],
  ])('normalizes %s to %i ms', (value, expected) => {
    expect(normalizeOcppCsmsTimerMs(value, 7_000)).toBe(expected);
  });
});
