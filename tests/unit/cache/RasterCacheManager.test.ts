import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import LayerGroup from 'ol/layer/Group';
import TileLayer from 'ol/layer/Tile';

import RasterCacheManager from '@/cache/RasterCacheManager';
import type { CacheMetadata, RasterCacheOptions } from '@/cache/types';
import { MemoryCacheStorage } from '../../helpers/memoryCacheStorage';

function createManager(options?: RasterCacheOptions) {
  const storage = new MemoryCacheStorage();
  const layerGroup = new LayerGroup();
  const manager = new RasterCacheManager(storage, layerGroup, options);
  return { manager, storage, layerGroup };
}

function rasterCache(id: string, values: Partial<CacheMetadata> = {}): CacheMetadata {
  return {
    id: `raster:cache:${id}`,
    name: `Carte ${id}`,
    type: 'raster',
    created: new Date(2026, 0, 1),
    modified: new Date(2026, 0, 1),
    size: 0,
    ...values,
  };
}

function cacheOrder(order: string[]): CacheMetadata {
  return rasterCache('order', { name: 'Cache Order', extra: { order } });
}

function cacheLayer(id: string) {
  return new TileLayer({ properties: { name: `cache_${id}` } });
}

function layerNames(layerGroup: LayerGroup) {
  return layerGroup.getLayers().getArray().map((layer) => layer.get('name'));
}

describe('RasterCacheManager', () => {
  beforeEach(() => {
    // The download and layer methods are not implemented yet and say so in the console.
    vi.spyOn(console, 'warn').mockImplementation(() => {});
  });

  describe('constructor', () => {
    it('adds to the layer group a layer for the extents, hidden from the layer switcher', () => {
      const { manager, layerGroup } = createManager();

      const extentLayer = manager.getExtentLayer();

      expect(layerGroup.getLayers().getArray()).toEqual([extentLayer]);
      expect(extentLayer.get('name')).toBe('Emprises');
      expect(extentLayer.get('displayInLayerSwitcher')).toBe(false);
    });
  });

  describe('getCachePath', () => {
    it('defaults to the geoportail directory', () => {
      const { manager } = createManager();

      expect(manager.getCachePath()).toBe('geoportail/');
    });

    it('joins the cache root and the directory name of the options', () => {
      const { manager } = createManager({ cacheRoot: 'FILE/cache/', dirName: 'plan-ign' });

      expect(manager.getCachePath()).toBe('FILE/cache/plan-ign/');
    });
  });

  describe('getDefaultLayerName', () => {
    it('returns the Geoportail map layer', () => {
      const { manager } = createManager();

      expect(manager.getDefaultLayerName()).toBe('GEOGRAPHICALGRIDSYSTEMS.MAPS');
    });
  });

  describe('getExtentManager', () => {
    it('gives an extent manager that saves in the cache storage', async () => {
      const { manager, storage } = createManager();

      await manager.getExtentManager().addExtent('Paris', [[250000, 6240000, 270000, 6260000]]);

      expect(storage.metadata.has('extent:Paris')).toBe(true);
    });
  });

  describe('deleteCache', () => {
    it('refuses an unknown cache', async () => {
      const { manager } = createManager();

      await expect(manager.deleteCache('inconnu')).rejects.toThrow('Cache inconnu not found');
    });

    it('deletes the tiles and the metadata of the cache, and keeps the other caches', async () => {
      const { manager, storage } = createManager();
      await storage.saveMetadata('raster:cache:plan', rasterCache('plan'));
      await storage.saveMetadata('raster:cache:ortho', rasterCache('ortho'));
      await storage.saveTile('raster:cache:plan/15-11000-16000', new Blob(['tile']));
      await storage.saveTile('raster:cache:plan/15-11001-16000', new Blob(['tile']));
      await storage.saveTile('raster:cache:ortho/15-11000-16000', new Blob(['tile']));

      await manager.deleteCache('plan');

      expect([...storage.tiles.keys()]).toEqual(['raster:cache:ortho/15-11000-16000']);
      expect(storage.metadata.has('raster:cache:plan')).toBe(false);
      expect(storage.metadata.has('raster:cache:ortho')).toBe(true);
    });

    it('removes the layer of the cache from the layer group', async () => {
      const { manager, storage, layerGroup } = createManager();
      await storage.saveMetadata('raster:cache:plan', rasterCache('plan'));
      layerGroup.getLayers().extend([cacheLayer('plan'), cacheLayer('ortho')]);

      await manager.deleteCache('plan');

      expect(layerNames(layerGroup)).toEqual(['Emprises', 'cache_ortho']);
    });

    it('saves the order of the remaining caches', async () => {
      const { manager, storage } = createManager();
      await storage.saveMetadata('raster:cache:plan', rasterCache('plan'));
      await storage.saveMetadata('raster:cache:ortho', rasterCache('ortho'));

      await manager.deleteCache('plan');

      expect(storage.metadata.get('raster:cache:order')?.extra).toEqual({ order: ['ortho'] });
    });
  });

  describe('loadCache', () => {
    it('refuses an unknown cache', async () => {
      const { manager } = createManager();

      await expect(manager.loadCache('inconnu')).rejects.toThrow('Cache inconnu not found');
    });

    it('asks for the layer of a known cache', async () => {
      const { manager, storage } = createManager();
      await storage.saveMetadata('raster:cache:plan', rasterCache('plan'));
      const onLayerAdd = vi.fn();
      manager.getEventManager().on('cache:layer:add', onLayerAdd);

      await manager.loadCache('plan');

      expect(onLayerAdd).toHaveBeenCalledWith(expect.objectContaining({ id: 'plan' }));
    });
  });

  describe('startDownload', () => {
    it('announces the start of the download', async () => {
      const { manager } = createManager();
      const onStart = vi.fn();
      manager.getEventManager().on('cache:download:start', onStart);

      await manager.startDownload('plan');

      expect(onStart).toHaveBeenCalledWith(expect.objectContaining({ id: 'plan' }));
    });
  });

  describe('pauseDownload', () => {
    it('announces the pause of the running download', async () => {
      const { manager } = createManager();
      const onPause = vi.fn();
      manager.getEventManager().on('cache:download:pause', onPause);
      await manager.startDownload('plan');

      await manager.pauseDownload('plan');

      expect(onPause).toHaveBeenCalledWith(expect.objectContaining({ id: 'plan' }));
    });

    it('ignores a cache that is not downloading', async () => {
      const { manager } = createManager();
      const onPause = vi.fn();
      manager.getEventManager().on('cache:download:pause', onPause);
      await manager.startDownload('plan');

      await manager.pauseDownload('ortho');

      expect(onPause).not.toHaveBeenCalled();
    });
  });

  describe('cancelDownload', () => {
    it('announces the cancellation of the running download, once', async () => {
      const { manager } = createManager();
      const onCancel = vi.fn();
      manager.getEventManager().on('cache:download:cancel', onCancel);
      await manager.startDownload('plan');

      await manager.cancelDownload('plan');
      await manager.cancelDownload('plan');

      expect(onCancel).toHaveBeenCalledOnce();
      expect(onCancel).toHaveBeenCalledWith(expect.objectContaining({ id: 'plan' }));
    });

    it('ignores a cache that is not downloading', async () => {
      const { manager } = createManager();
      const onCancel = vi.fn();
      manager.getEventManager().on('cache:download:cancel', onCancel);

      await manager.cancelDownload('plan');

      expect(onCancel).not.toHaveBeenCalled();
    });
  });

  describe('getDownloadProgress', () => {
    it('refuses an unknown cache', async () => {
      const { manager } = createManager();

      await expect(manager.getDownloadProgress('inconnu')).rejects.toThrow('Cache inconnu not found');
    });

    it('computes the progress from the tiles saved and the tiles expected', async () => {
      const { manager, storage } = createManager();
      await storage.saveMetadata('raster:cache:plan', rasterCache('plan', {
        size: 2048,
        tileCount: 25,
        extra: { totalTiles: 100, downloadStatus: 'downloading', estimatedSize: 8192 },
      }));

      expect(await manager.getDownloadProgress('plan')).toEqual({
        id: 'plan',
        type: 'raster',
        total: 100,
        current: 25,
        percent: 25,
        status: 'downloading',
        bytesDownloaded: 2048,
        bytesTotal: 8192,
      });
    });

    it('reports a complete cache at 0 % when the expected tiles are unknown', async () => {
      const { manager, storage } = createManager();
      await storage.saveMetadata('raster:cache:plan', rasterCache('plan', { size: 2048 }));

      expect(await manager.getDownloadProgress('plan')).toEqual({
        id: 'plan',
        type: 'raster',
        total: 0,
        current: 0,
        percent: 0,
        status: 'complete',
        bytesDownloaded: 2048,
        bytesTotal: 0,
      });
    });
  });

  describe('removeCacheLayer', () => {
    it('removes the layer of the cache and keeps the others', async () => {
      const { manager, layerGroup } = createManager();
      layerGroup.getLayers().extend([cacheLayer('plan'), cacheLayer('ortho')]);

      await manager.removeCacheLayer('ortho');

      expect(layerNames(layerGroup)).toEqual(['Emprises', 'cache_plan']);
    });

    it('does nothing when the cache has no layer', async () => {
      const { manager, layerGroup } = createManager();
      layerGroup.getLayers().push(cacheLayer('plan'));

      await manager.removeCacheLayer('ortho');

      expect(layerNames(layerGroup)).toEqual(['Emprises', 'cache_plan']);
    });
  });

  // The manager puts the cache layers back in the saved order after a layer leaves the group.
  describe('order of the cache layers', () => {
    beforeEach(() => {
      vi.useFakeTimers();
    });

    afterEach(() => {
      vi.useRealTimers();
    });

    it('sorts the cache layers in the saved order, after the layers that are not caches', async () => {
      const { manager, storage, layerGroup } = createManager();
      await storage.saveMetadata('raster:cache:order', cacheOrder(['plan', 'ortho', 'scan25']));
      layerGroup.getLayers().extend([cacheLayer('scan25'), cacheLayer('plan'), cacheLayer('ortho'), cacheLayer('ancien')]);

      await manager.removeCacheLayer('ancien');
      await vi.runAllTimersAsync();

      expect(layerNames(layerGroup)).toEqual(['Emprises', 'cache_plan', 'cache_ortho', 'cache_scan25']);
    });

    it('keeps the layers as they are when no order is saved', async () => {
      const { manager, layerGroup } = createManager();
      layerGroup.getLayers().extend([cacheLayer('scan25'), cacheLayer('plan'), cacheLayer('ancien')]);

      await manager.removeCacheLayer('ancien');
      await vi.runAllTimersAsync();

      expect(layerNames(layerGroup)).toEqual(['Emprises', 'cache_scan25', 'cache_plan']);
    });

    it('announces an error when the saved order cannot be read', async () => {
      const { manager, storage, layerGroup } = createManager();
      layerGroup.getLayers().push(cacheLayer('ancien'));
      const error = new Error('Storage unavailable');
      vi.spyOn(storage, 'getMetadata').mockRejectedValue(error);
      const onError = vi.fn();
      manager.getEventManager().on('cache:error', onError);

      await manager.removeCacheLayer('ancien');
      await vi.runAllTimersAsync();

      expect(onError).toHaveBeenCalledWith({ type: 'reorder', message: 'Failed to reorder cache layers', error });
    });

    it('keeps the error to itself with the silentErrors option', async () => {
      const { manager, storage, layerGroup } = createManager({ silentErrors: true });
      layerGroup.getLayers().push(cacheLayer('ancien'));
      vi.spyOn(storage, 'getMetadata').mockRejectedValue(new Error('Storage unavailable'));
      const onError = vi.fn();
      manager.getEventManager().on('cache:error', onError);

      await manager.removeCacheLayer('ancien');
      await vi.runAllTimersAsync();

      expect(onError).not.toHaveBeenCalled();
    });
  });
});
