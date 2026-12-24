import { afterEach, describe, expect, it } from 'vitest';
import {
  claimHttpIdempotency,
  clearIdempotencyCacheForTests,
  clearWsIdempotencyCacheForTests,
  getIdempotencyRecord,
  isWsIdempotencyReplay,
  markWsIdempotencyAccepted,
  setIdempotencyRecord,
} from '../data/idempotency-cache.js';

afterEach(() => {
  clearIdempotencyCacheForTests();
  clearWsIdempotencyCacheForTests();
});

describe('idempotency-cache', () => {
  it('returns cached HTTP responses within TTL', async () => {
    await setIdempotencyRecord('key-1', 200, { ok: true });
    const hit = await getIdempotencyRecord('key-1');
    expect(hit?.statusCode).toBe(200);
    expect(hit?.body).toEqual({ ok: true });
  });

  it('tells a repeat from a key conflict while the first request is still running', async () => {
    expect((await claimHttpIdempotency('key-2', 'body-a')).kind).toBe('proceed');
    expect((await claimHttpIdempotency('key-2', 'body-a')).kind).toBe('in_flight');
    expect((await claimHttpIdempotency('key-2', 'body-b')).kind).toBe('conflict');
  });

  it('tracks WS idempotency keys to prevent double execution', async () => {
    expect(await isWsIdempotencyReplay('ws-1')).toBe(false);
    await markWsIdempotencyAccepted('ws-1');
    expect(await isWsIdempotencyReplay('ws-1')).toBe(true);
  });
});
