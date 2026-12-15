import { beforeEach, describe, expect, it, vi } from 'vitest';
import type { ApiClient } from 'collaboratif-client-api';
import { createEmpty } from 'ol/extent';
import LayerGroup from 'ol/layer/Group';

import CacheManager from '@/cache/CacheManager';
import RasterCacheManager from '@/cache/RasterCacheManager';
import type { CacheMetadata, VectorCacheMetadata } from '@/cache/types';
import { VectorCacheManager } from '@/cache/VectorCacheManager';
import { MemoryCacheStorage } from '../../helpers/memoryCacheStorage';

function createManager() {
  const storage = new MemoryCacheStorage();
  const rasterManager = new RasterCacheManager(storage, new LayerGroup());
  const vectorManager = new VectorCacheManager(storage, {} as ApiClient);
  const manager = new CacheManager(storage, rasterManager, vectorManager);
  return { manager, storage, rasterManager, vectorManager };
}

function rasterCache(id: string): CacheMetadata {
  return {
    id: `raster:cache:${id}`,
    name: `Carte ${id}`,
    type: 'raster',
    created: new Date(2026, 0, 1),
    modified: new Date(2026, 0, 1),
    size: 4096,
  };
}

function vectorCache(id: string): VectorCacheMetadata {
  return {
    id,
    name: `Données ${id}`,
    type: 'vector',
    created: new Date(2026, 0, 1),
    modified: new Date(2026, 0, 1),
    size: 0,
    id_guichet: 5,
    nom: `Données ${id}`,
    layers: [],
    extent: createEmpty(),
  };
}

describe('CacheManager', () => {
  beforeEach(() => {
    // Deleting a raster cache removes its layer, which RasterCacheManager does not implement yet and says so.
    vi.spyOn(console, 'warn').mockImplementation(() => {});
  });

  describe('listAllCaches', () => {
    it('lists the raster caches and the vector caches, and nothing else', async () => {
      const { manager, storage } = createManager();
      await storage.saveMetadata('raster:cache:plan', rasterCache('plan'));
      await storage.saveMetadata('vector:cache:1', vectorCache('1'));
      await storage.saveMetadata('extent:Paris', { ...rasterCache('Paris'), id: 'extent:Paris' });

      const caches = await manager.listAllCaches();

      expect(caches).toEqual([rasterCache('plan'), vectorCache('1')]);
    });

    it('returns an empty list without cache', async () => {
      const { manager } = createManager();

      expect(await manager.listAllCaches()).toEqual([]);
    });
  });

  describe('deleteCache', () => {
    it.each([
      ['its id', 'plan'],
      ['its storage key', 'raster:cache:plan'],
    ])('deletes a raster cache found by %s', async (_name, id) => {
      const { manager, storage, rasterManager, vectorManager } = createManager();
      await storage.saveMetadata('raster:cache:plan', rasterCache('plan'));
      const deleteRaster = vi.spyOn(rasterManager, 'deleteCache');
      const deleteVector = vi.spyOn(vectorManager, 'deleteCache');

      await manager.deleteCache(id);

      expect(deleteRaster).toHaveBeenCalledWith('plan');
      expect(deleteVector).not.toHaveBeenCalled();
      expect(storage.metadata.has('raster:cache:plan')).toBe(false);
    });

    it.each([
      ['its id', '1'],
      ['its storage key', 'vector:cache:1'],
    ])('deletes a vector cache found by %s', async (_name, id) => {
      const { manager, storage, rasterManager, vectorManager } = createManager();
      await storage.saveMetadata('vector:cache:1', vectorCache('1'));
      const deleteRaster = vi.spyOn(rasterManager, 'deleteCache');
      const deleteVector = vi.spyOn(vectorManager, 'deleteCache');

      await manager.deleteCache(id);

      expect(deleteVector).toHaveBeenCalledWith('1');
      expect(deleteRaster).not.toHaveBeenCalled();
      expect(storage.metadata.has('vector:cache:1')).toBe(false);
    });

    it('refuses an unknown cache', async () => {
      const { manager } = createManager();

      await expect(manager.deleteCache('inconnu')).rejects.toThrow('Cache not found: inconnu');
    });
  });

  describe('getCacheInfo', () => {
    it('returns the metadata of a raster cache', async () => {
      const { manager, storage } = createManager();
      await storage.saveMetadata('raster:cache:plan', rasterCache('plan'));

      expect(await manager.getCacheInfo('plan')).toEqual(rasterCache('plan'));
      expect(await manager.getCacheInfo('raster:cache:plan')).toEqual(rasterCache('plan'));
    });

    it('returns the metadata of a vector cache', async () => {
      const { manager, storage } = createManager();
      await storage.saveMetadata('vector:cache:1', vectorCache('1'));

      expect(await manager.getCacheInfo('1')).toEqual(vectorCache('1'));
      expect(await manager.getCacheInfo('vector:cache:1')).toEqual(vectorCache('1'));
    });

    it('returns null for an unknown cache', async () => {
      const { manager } = createManager();

      expect(await manager.getCacheInfo('inconnu')).toBeNull();
    });
  });

  describe('getStorageInfo', () => {
    it('returns the used space and the free space of the storage', async () => {
      const { manager, storage } = createManager();
      await storage.saveTile('raster:cache:plan/15-11000-16000', new Blob(['12345']));
      storage.freeSpace = 2048;

      expect(await manager.getStorageInfo()).toEqual({ used: 5, free: 2048 });
    });
  });

  describe('clearAllCaches', () => {
    it('deletes every raster cache and every vector cache', async () => {
      const { manager, storage } = createManager();
      await storage.saveMetadata('raster:cache:plan', rasterCache('plan'));
      await storage.saveMetadata('raster:cache:ortho', rasterCache('ortho'));
      await storage.saveMetadata('vector:cache:1', vectorCache('1'));
      await storage.saveTile('raster:cache:plan/15-11000-16000', new Blob(['tile']));

      await manager.clearAllCaches();

      expect(await manager.getCacheInfo('plan')).toBeNull();
      expect(await manager.getCacheInfo('ortho')).toBeNull();
      expect(await manager.getCacheInfo('1')).toBeNull();
      expect(storage.tiles.size).toBe(0);
    });

    it('keeps the saved extents', async () => {
      const { manager, storage, rasterManager } = createManager();
      await rasterManager.getExtentManager().addExtent('Paris', [[250000, 6240000, 270000, 6260000]]);
      await storage.saveMetadata('vector:cache:1', vectorCache('1'));

      await manager.clearAllCaches();

      expect(await rasterManager.getExtentManager().getNames()).toEqual(['Paris']);
    });
  });

  describe('getRasterManager', () => {
    it('returns the raster cache manager', () => {
      const { manager, rasterManager } = createManager();

      expect(manager.getRasterManager()).toBe(rasterManager);
    });
  });

  describe('getVectorManager', () => {
    it('returns the vector cache manager', () => {
      const { manager, vectorManager } = createManager();

      expect(manager.getVectorManager()).toBe(vectorManager);
    });
  });
});
