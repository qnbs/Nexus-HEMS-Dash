import type { Express } from 'express';
import express from 'express';
import supertest from 'supertest';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { computeAdapterHealth, warnIfLiveDeviceMapActive } from '../protocols/index.js';
import { createHealthRoutes } from '../routes/health.routes.js';

describe('GET /api/health', () => {
  let app: Express;

  beforeEach(() => {
    app = express();
    app.use(createHealthRoutes());
  });

  it('returns 200 healthy in mock mode', async () => {
    const originalMode = process.env.ADAPTER_MODE;
    const originalReadOnly = process.env.READ_ONLY_MODE;
    process.env.ADAPTER_MODE = 'mock';
    delete process.env.READ_ONLY_MODE;
    try {
      const res = await supertest(app).get('/api/health').expect(200);
      expect(res.body.status).toBe('healthy');
      expect(res.body.mode).toBe('mock');
      expect(res.body.readOnly).toBe(false);
      expect(res.body.adapters).toEqual([]);
      expect(typeof res.body.version).toBe('string');
      expect(res.body.version.length).toBeGreaterThan(0);
    } finally {
      if (originalMode === undefined) delete process.env.ADAPTER_MODE;
      else process.env.ADAPTER_MODE = originalMode;
      if (originalReadOnly === undefined) delete process.env.READ_ONLY_MODE;
      else process.env.READ_ONLY_MODE = originalReadOnly;
    }
  });

  it('exposes optional gitSha and buildTime from env', async () => {
    const originalSha = process.env.GIT_SHA;
    const originalTime = process.env.BUILD_TIME_ISO;
    process.env.GIT_SHA = '1111111111111111111111111111111111111111';
    process.env.BUILD_TIME_ISO = '2026-10-02T08:00:00Z';
    try {
      const res = await supertest(app).get('/api/health').expect(200);
      expect(res.body.gitSha).toBe('111111111111');
      expect(res.body.buildTime).toBe('2026-10-02T08:00:00Z');
    } finally {
      if (originalSha === undefined) delete process.env.GIT_SHA;
      else process.env.GIT_SHA = originalSha;
      if (originalTime === undefined) delete process.env.BUILD_TIME_ISO;
      else process.env.BUILD_TIME_ISO = originalTime;
    }
  });

  it('exposes walStorageClass ephemeral with durability notice', async () => {
    const originalWal = process.env.NEXUS_HEMS_WAL_STORAGE_CLASS;
    process.env.NEXUS_HEMS_WAL_STORAGE_CLASS = 'ephemeral';
    try {
      const res = await supertest(app).get('/api/health').expect(200);
      expect(res.body.walStorageClass).toBe('ephemeral');
      expect(res.body.walDurabilityNotice).toMatch(/Pod recreation/i);
    } finally {
      if (originalWal === undefined) delete process.env.NEXUS_HEMS_WAL_STORAGE_CLASS;
      else process.env.NEXUS_HEMS_WAL_STORAGE_CLASS = originalWal;
    }
  });

  it('exposes readOnly=true when READ_ONLY_MODE is set', async () => {
    const originalReadOnly = process.env.READ_ONLY_MODE;
    process.env.READ_ONLY_MODE = 'true';
    try {
      const res = await supertest(app).get('/api/health').expect(200);
      expect(res.body.readOnly).toBe(true);
    } finally {
      if (originalReadOnly === undefined) delete process.env.READ_ONLY_MODE;
      else process.env.READ_ONLY_MODE = originalReadOnly;
    }
  });

  it('returns 503 unhealthy when live mode has no configured adapters', async () => {
    const originalMode = process.env.ADAPTER_MODE;
    const originalAllow = process.env.ALLOW_LIVE_HARDWARE;
    process.env.ADAPTER_MODE = 'live';
    process.env.ALLOW_LIVE_HARDWARE = 'true';
    try {
      const res = await supertest(app).get('/api/health').expect(503);
      expect(res.body.status).toBe('unhealthy');
      expect(res.body.mode).toBe('live');
    } finally {
      if (originalMode === undefined) delete process.env.ADAPTER_MODE;
      else process.env.ADAPTER_MODE = originalMode;
      if (originalAllow === undefined) delete process.env.ALLOW_LIVE_HARDWARE;
      else process.env.ALLOW_LIVE_HARDWARE = originalAllow;
    }
  });

  it('stays healthy when live is requested without ALLOW_LIVE_HARDWARE', async () => {
    const originalMode = process.env.ADAPTER_MODE;
    const originalAllow = process.env.ALLOW_LIVE_HARDWARE;
    process.env.ADAPTER_MODE = 'live';
    delete process.env.ALLOW_LIVE_HARDWARE;
    try {
      const res = await supertest(app).get('/api/health').expect(200);
      expect(res.body.status).toBe('healthy');
      expect(res.body.mode).toBe('mock');
    } finally {
      if (originalMode === undefined) delete process.env.ADAPTER_MODE;
      else process.env.ADAPTER_MODE = originalMode;
      if (originalAllow === undefined) delete process.env.ALLOW_LIVE_HARDWARE;
      else process.env.ALLOW_LIVE_HARDWARE = originalAllow;
    }
  });
});

describe('computeAdapterHealth', () => {
  it('treats mock mode as healthy regardless of adapter list', () => {
    const summary = computeAdapterHealth('mock', [
      { id: 'a', protocol: 'modbus-sunspec', status: 'failed' },
    ]);
    expect(summary.overall).toBe('healthy');
  });

  it('marks live mode with no adapters as unhealthy', () => {
    const summary = computeAdapterHealth('live', []);
    expect(summary.overall).toBe('unhealthy');
  });

  it('marks live mode as unhealthy when any adapter failed', () => {
    const summary = computeAdapterHealth('live', [
      { id: 'm1', protocol: 'modbus-sunspec', status: 'healthy' },
      { id: 'm2', protocol: 'modbus-sunspec', status: 'failed', error: 'Connection refused' },
    ]);
    expect(summary.overall).toBe('unhealthy');
  });

  it('marks live mode as degraded when adapters are starting', () => {
    const summary = computeAdapterHealth('live', [
      { id: 'm1', protocol: 'modbus-sunspec', status: 'healthy' },
      { id: 'm2', protocol: 'modbus-sunspec', status: 'starting' },
    ]);
    expect(summary.overall).toBe('degraded');
  });

  it('marks live mode as healthy when all adapters are healthy', () => {
    const summary = computeAdapterHealth('live', [
      { id: 'm1', protocol: 'modbus-sunspec', status: 'healthy' },
      { id: 'mqtt-1', protocol: 'victron-mqtt', status: 'healthy' },
    ]);
    expect(summary.overall).toBe('healthy');
  });
});

describe('warnIfLiveDeviceMapActive', () => {
  it('logs a warning when live mode has device-map targets', () => {
    const warnSpy = vi.spyOn(console, 'warn').mockImplementation(() => {});
    try {
      warnIfLiveDeviceMapActive(2, {
        ADAPTER_MODE: 'live',
        ALLOW_LIVE_HARDWARE: 'true',
      });
      expect(warnSpy).toHaveBeenCalledWith(expect.stringContaining('2 device target'));
    } finally {
      warnSpy.mockRestore();
    }
  });

  it('does not warn in mock mode', () => {
    const warnSpy = vi.spyOn(console, 'warn').mockImplementation(() => {});
    try {
      warnIfLiveDeviceMapActive(3, { ADAPTER_MODE: 'mock' });
      expect(warnSpy).not.toHaveBeenCalled();
    } finally {
      warnSpy.mockRestore();
    }
  });

  it('does not warn when device map is empty', () => {
    const warnSpy = vi.spyOn(console, 'warn').mockImplementation(() => {});
    try {
      warnIfLiveDeviceMapActive(0, {
        ADAPTER_MODE: 'live',
        ALLOW_LIVE_HARDWARE: 'true',
      });
      expect(warnSpy).not.toHaveBeenCalled();
    } finally {
      warnSpy.mockRestore();
    }
  });
});

describe('health report as mounted by the server', () => {
  const mountedApp = async () => {
    vi.resetModules();
    const { createAuthRoutes } = await import('../routes/auth.routes.js');
    const { createHealthRoutes } = await import('../routes/health.routes.js');
    return supertest(express().use(createAuthRoutes()).use(createHealthRoutes()));
  };

  afterEach(() => {
    vi.unstubAllEnvs();
  });

  it('reports the real mode, read-only flag and adapters, without JWT metadata (MED-05)', async () => {
    vi.stubEnv('ADAPTER_MODE', 'mock');
    vi.stubEnv('READ_ONLY_MODE', 'true');
    const { body } = await (await mountedApp()).get('/api/health').expect(200);
    expect(body).toMatchObject({ status: 'healthy', mode: 'mock', readOnly: true, adapters: [] });
    for (const key of ['kid', 'algorithm', 'rotationDueIn']) expect(body).not.toHaveProperty(key);
  });

  it('stays live when the adapters are not healthy', async () => {
    vi.doMock('../protocols/index.js', () => ({
      getAdapterHealthSummary: () => ({ overall: 'unhealthy', mode: 'live', adapters: [] }),
    }));
    try {
      const app = await mountedApp();
      await app.get('/api/health').expect(503);
      await app.get('/api/health/live').expect(200, { status: 'ok' });
    } finally {
      vi.doUnmock('../protocols/index.js');
    }
  });
});
