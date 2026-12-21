import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import 'fake-indexeddb/auto';
import {
  cacheEnergySnapshot,
  cacheSankeyData,
  cacheTariffData,
  clearOfflineCache,
  DEFAULT_MAX_ENERGY_SNAPSHOTS,
  db,
  evictOldestOfflineEntries,
  getBrowserStorageUsage,
  getLatestEnergySnapshot,
  getLatestSankeyData,
  getLatestTariffData,
  getStorageStats,
  isQuotaExceededError,
  LOW_FREE_STORAGE_BYTES,
  LOW_STORAGE_MAX_ENERGY_SNAPSHOTS,
  monitorOfflineStorageQuota,
  OFFLINE_STORAGE_QUOTA_WARNING_RATIO,
  resolveMaxEnergySnapshots,
} from '../lib/offline-cache';

describe('Offline Cache (IndexedDB)', () => {
  beforeEach(async () => {
    await db.energySnapshots.clear();
    await db.sankeySnapshots.clear();
    await db.tariffData.clear();
    await db.userPreferences.clear();
  });

  describe('Energy Snapshots', () => {
    it('should cache and retrieve an energy snapshot', async () => {
      const mockData = { pvPower: 3500, gridPower: -200 };
      await cacheEnergySnapshot(mockData);

      const latest = await getLatestEnergySnapshot();
      expect(latest).not.toBeNull();
      expect(latest!.data).toEqual(mockData);
      expect(latest!.ageMinutes).toBeTypeOf('number');
    });

    it('should return null when no snapshots exist', async () => {
      const latest = await getLatestEnergySnapshot();
      expect(latest).toBeNull();
    });

    it('should return the most recent snapshot', async () => {
      await cacheEnergySnapshot({ pvPower: 1000 });
      await new Promise((r) => setTimeout(r, 10));
      await cacheEnergySnapshot({ pvPower: 2000 });

      const latest = await getLatestEnergySnapshot();
      expect((latest!.data as { pvPower: number }).pvPower).toBe(2000);
    });
  });

  describe('Sankey Data', () => {
    it('should cache and retrieve Sankey data', async () => {
      const nodes = [{ name: 'PV' }, { name: 'Grid' }];
      const links = [{ source: 0, target: 1, value: 500 }];
      await cacheSankeyData(nodes, links);

      const latest = await getLatestSankeyData();
      expect(latest).not.toBeNull();
      expect(latest!.nodes).toEqual(nodes);
      expect(latest!.links).toEqual(links);
    });

    it('should return null when no Sankey data exists', async () => {
      const latest = await getLatestSankeyData();
      expect(latest).toBeNull();
    });
  });

  describe('Tariff Data', () => {
    it('should cache and retrieve tariff data', async () => {
      const tariff = [{ timestamp: Date.now(), price: 0.15 }];
      await cacheTariffData('tibber', tariff, 60);

      const cached = await getLatestTariffData('tibber');
      expect(cached).not.toBeNull();
      expect(cached!.data).toEqual(tariff);
    });

    it('should return null for unknown provider', async () => {
      const cached = await getLatestTariffData('tibber');
      expect(cached).toBeNull();
    });
  });

  describe('Storage Stats', () => {
    it('should report zero counts when empty', async () => {
      const stats = await getStorageStats();
      expect(stats.energySnapshots).toBe(0);
      expect(stats.sankeySnapshots).toBe(0);
      expect(stats.tariffEntries).toBe(0);
    });

    it('should count entries after caching', async () => {
      await cacheEnergySnapshot({ pvPower: 100 });
      await cacheSankeyData([{ name: 'PV' }], []);
      const stats = await getStorageStats();
      expect(stats.energySnapshots).toBe(1);
      expect(stats.sankeySnapshots).toBe(1);
    });
  });

  describe('Clear Cache', () => {
    it('should clear all cached data', async () => {
      await cacheEnergySnapshot({ pvPower: 100 });
      await cacheSankeyData([{ name: 'PV' }], []);
      await clearOfflineCache();
      const stats = await getStorageStats();
      expect(stats.energySnapshots).toBe(0);
      expect(stats.sankeySnapshots).toBe(0);
    });
  });

  describe('Database schema', () => {
    it('should have all required tables', () => {
      expect(db.energySnapshots).toBeDefined();
      expect(db.sankeySnapshots).toBeDefined();
      expect(db.tariffData).toBeDefined();
      expect(db.userPreferences).toBeDefined();
    });
  });

  describe('Storage quota monitoring (LOW-05)', () => {
    const originalStorage = navigator.storage;

    afterEach(() => {
      Object.defineProperty(navigator, 'storage', {
        configurable: true,
        value: originalStorage,
      });
      vi.useRealTimers();
      vi.restoreAllMocks();
    });

    it('getBrowserStorageUsage returns ratio when estimate is available', async () => {
      Object.defineProperty(navigator, 'storage', {
        configurable: true,
        value: {
          estimate: vi.fn().mockResolvedValue({ usage: 850, quota: 1000 }),
        },
      });

      const usage = await getBrowserStorageUsage();
      expect(usage).toEqual({ usage: 850, quota: 1000, ratio: 0.85 });
    });

    it('getBrowserStorageUsage returns null when quota is zero', async () => {
      Object.defineProperty(navigator, 'storage', {
        configurable: true,
        value: {
          estimate: vi.fn().mockResolvedValue({ usage: 100, quota: 0 }),
        },
      });

      expect(await getBrowserStorageUsage()).toBeNull();
    });

    it('evictOldestOfflineEntries removes oldest energy snapshots first', async () => {
      await cacheEnergySnapshot({ pvPower: 100 });
      await new Promise((r) => setTimeout(r, 10));
      await cacheEnergySnapshot({ pvPower: 200 });

      const evicted = await evictOldestOfflineEntries(1);
      expect(evicted).toBe(1);

      const latest = await getLatestEnergySnapshot();
      expect((latest!.data as { pvPower: number }).pvPower).toBe(200);
    });

    it('monitorOfflineStorageQuota warns once and evicts when ratio exceeds threshold', async () => {
      const onWarning = vi.fn();

      Object.defineProperty(navigator, 'storage', {
        configurable: true,
        value: {
          estimate: vi.fn().mockResolvedValue({
            usage: OFFLINE_STORAGE_QUOTA_WARNING_RATIO * 1000 + 50,
            quota: 1000,
          }),
        },
      });

      await cacheEnergySnapshot({ pvPower: 100 });
      await new Promise((r) => setTimeout(r, 10));
      await cacheEnergySnapshot({ pvPower: 200 });

      const stop = monitorOfflineStorageQuota({
        checkIntervalMs: 60_000,
        onWarning,
      });

      await vi.waitFor(() => {
        expect(onWarning).toHaveBeenCalledTimes(1);
      });

      expect(onWarning.mock.calls[0][0].ratio).toBeGreaterThanOrEqual(
        OFFLINE_STORAGE_QUOTA_WARNING_RATIO,
      );

      const stats = await getStorageStats();
      expect(stats.energySnapshots).toBeLessThan(2);

      stop();
    });
  });

  describe('Adaptive energy snapshot trimming (mobile quota headroom)', () => {
    const originalStorage = navigator.storage;

    afterEach(() => {
      Object.defineProperty(navigator, 'storage', {
        configurable: true,
        value: originalStorage,
      });
      vi.restoreAllMocks();
    });

    it('resolveMaxEnergySnapshots returns default when usage is null or >= 20 MiB free', () => {
      expect(resolveMaxEnergySnapshots(null)).toBe(DEFAULT_MAX_ENERGY_SNAPSHOTS);
      expect(
        resolveMaxEnergySnapshots({
          usage: 30 * 1024 * 1024,
          quota: 50 * 1024 * 1024,
          ratio: 0.6,
        }),
      ).toBe(DEFAULT_MAX_ENERGY_SNAPSHOTS);
    });

    it('resolveMaxEnergySnapshots returns 500 when free space is below 20 MiB', () => {
      const quota = 50 * 1024 * 1024;
      const usage = quota - (LOW_FREE_STORAGE_BYTES - 1);
      expect(
        resolveMaxEnergySnapshots({
          usage,
          quota,
          ratio: usage / quota,
        }),
      ).toBe(LOW_STORAGE_MAX_ENERGY_SNAPSHOTS);
    });

    it('trims energySnapshots to 500 entries when free storage is below 20 MiB', async () => {
      const quota = 50 * 1024 * 1024;
      const usage = 35 * 1024 * 1024; // 15 MiB free
      Object.defineProperty(navigator, 'storage', {
        configurable: true,
        value: {
          estimate: vi.fn().mockResolvedValue({ usage, quota }),
        },
      });

      const baseTs = Date.now() - 10_000;
      const seed = Array.from({ length: LOW_STORAGE_MAX_ENERGY_SNAPSHOTS + 5 }, (_, i) => ({
        timestamp: baseTs + i,
        data: JSON.stringify({ pvPower: i }),
        createdAt: baseTs + i,
      }));
      await db.energySnapshots.bulkAdd(seed);

      await cacheEnergySnapshot({ pvPower: 9999 });

      const count = await db.energySnapshots.count();
      expect(count).toBe(LOW_STORAGE_MAX_ENERGY_SNAPSHOTS);

      const latest = await getLatestEnergySnapshot();
      expect((latest!.data as { pvPower: number }).pvPower).toBe(9999);

      const oldest = await db.energySnapshots.orderBy('timestamp').first();
      expect((JSON.parse(oldest!.data) as { pvPower: number }).pvPower).toBe(6);
    });

    it('keeps more than 500 snapshots when free storage is >= 20 MiB', async () => {
      const quota = 100 * 1024 * 1024;
      const usage = 50 * 1024 * 1024; // 50 MiB free
      Object.defineProperty(navigator, 'storage', {
        configurable: true,
        value: {
          estimate: vi.fn().mockResolvedValue({ usage, quota }),
        },
      });

      const baseTs = Date.now() - 10_000;
      const seed = Array.from({ length: LOW_STORAGE_MAX_ENERGY_SNAPSHOTS + 5 }, (_, i) => ({
        timestamp: baseTs + i,
        data: JSON.stringify({ pvPower: i }),
        createdAt: baseTs + i,
      }));
      await db.energySnapshots.bulkAdd(seed);

      await cacheEnergySnapshot({ pvPower: 7777 });

      const count = await db.energySnapshots.count();
      expect(count).toBe(LOW_STORAGE_MAX_ENERGY_SNAPSHOTS + 6);
    });

    it('falls back to default retention when storage estimate is unavailable', async () => {
      Object.defineProperty(navigator, 'storage', {
        configurable: true,
        value: undefined,
      });

      const baseTs = Date.now() - 10_000;
      const seed = Array.from({ length: LOW_STORAGE_MAX_ENERGY_SNAPSHOTS + 5 }, (_, i) => ({
        timestamp: baseTs + i,
        data: JSON.stringify({ pvPower: i }),
        createdAt: baseTs + i,
      }));
      await db.energySnapshots.bulkAdd(seed);

      await cacheEnergySnapshot({ pvPower: 8888 });

      const count = await db.energySnapshots.count();
      expect(count).toBe(LOW_STORAGE_MAX_ENERGY_SNAPSHOTS + 6);
    });

    it('isQuotaExceededError detects direct and Dexie-wrapped QuotaExceededError', () => {
      const direct = new DOMException('Quota exceeded', 'QuotaExceededError');
      expect(isQuotaExceededError(direct)).toBe(true);
      expect(isQuotaExceededError({ name: 'DatabaseClosedError', inner: direct })).toBe(true);
      expect(isQuotaExceededError(new Error('Other failure'))).toBe(false);
      expect(isQuotaExceededError(null)).toBe(false);
    });

    it('recovers from QuotaExceededError before trimming and preserves recent/unrelated data', async () => {
      Object.defineProperty(navigator, 'storage', {
        configurable: true,
        value: {
          estimate: vi.fn().mockResolvedValue({
            usage: 35 * 1024 * 1024,
            quota: 50 * 1024 * 1024,
          }),
        },
      });

      await db.userPreferences.add({ key: 'theme', value: 'ocean-dark', updatedAt: Date.now() });
      await db.sankeySnapshots.add({
        timestamp: Date.now(),
        nodes: '[]',
        links: '[]',
        createdAt: Date.now(),
      });

      const baseTs = Date.now() - 10_000;
      await db.energySnapshots.bulkAdd(
        Array.from({ length: 10 }, (_, i) => ({
          timestamp: baseTs + i,
          data: JSON.stringify({ pvPower: i }),
          createdAt: baseTs + i,
        })),
      );

      const originalAdd = db.energySnapshots.add.bind(db.energySnapshots);
      const addSpy = vi
        .spyOn(db.energySnapshots, 'add')
        .mockImplementationOnce(async () => {
          throw new DOMException('Storage quota exceeded', 'QuotaExceededError');
        })
        .mockImplementation(originalAdd);

      await cacheEnergySnapshot({ pvPower: 4242 });

      expect(addSpy).toHaveBeenCalledTimes(2);
      const latest = await getLatestEnergySnapshot();
      expect((latest!.data as { pvPower: number }).pvPower).toBe(4242);

      // Oldest half evicted, most recent prior snapshots retained
      const remainingCount = await db.energySnapshots.count();
      expect(remainingCount).toBe(6);
      const oldest = await db.energySnapshots.orderBy('timestamp').first();
      expect((JSON.parse(oldest!.data) as { pvPower: number }).pvPower).toBe(5);

      // Unrelated persistent tables untouched
      expect(await db.userPreferences.count()).toBe(1);
      expect(await db.sankeySnapshots.count()).toBe(1);
    });

    it('serializes concurrent cacheEnergySnapshot writes under low storage limit', async () => {
      Object.defineProperty(navigator, 'storage', {
        configurable: true,
        value: {
          estimate: vi.fn().mockResolvedValue({
            usage: 35 * 1024 * 1024,
            quota: 50 * 1024 * 1024,
          }),
        },
      });

      const baseTs = Date.now() - 10_000;
      await db.energySnapshots.bulkAdd(
        Array.from({ length: LOW_STORAGE_MAX_ENERGY_SNAPSHOTS - 2 }, (_, i) => ({
          timestamp: baseTs + i,
          data: JSON.stringify({ pvPower: i }),
          createdAt: baseTs + i,
        })),
      );

      await Promise.all([
        cacheEnergySnapshot({ pvPower: 1001 }),
        cacheEnergySnapshot({ pvPower: 1002 }),
        cacheEnergySnapshot({ pvPower: 1003 }),
        cacheEnergySnapshot({ pvPower: 1004 }),
        cacheEnergySnapshot({ pvPower: 1005 }),
      ]);

      expect(await db.energySnapshots.count()).toBe(LOW_STORAGE_MAX_ENERGY_SNAPSHOTS);
    });

    it('does not evict existing snapshots on non-quota add errors', async () => {
      await db.energySnapshots.add({
        timestamp: Date.now() - 1000,
        data: JSON.stringify({ pvPower: 111 }),
        createdAt: Date.now() - 1000,
      });

      vi.spyOn(db.energySnapshots, 'add').mockRejectedValueOnce(new Error('Transient failure'));
      const errorSpy = vi.spyOn(console, 'error').mockImplementation(() => {});

      await cacheEnergySnapshot({ pvPower: 222 });

      expect(errorSpy).toHaveBeenCalledTimes(1);
      expect(await db.energySnapshots.count()).toBe(1);
      const latest = await getLatestEnergySnapshot();
      expect((latest!.data as { pvPower: number }).pvPower).toBe(111);
    });
  });
});
