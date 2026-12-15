import { describe, expect, it, vi } from 'vitest';
import type { ApiClient } from 'collaboratif-client-api';
import Feature from 'ol/Feature';
import type { Extent } from 'ol/extent';
import { createEmpty } from 'ol/extent';
import { Point } from 'ol/geom';
import { createXYZ } from 'ol/tilegrid';

import { VectorCacheManager } from '@/cache/VectorCacheManager';
import type { VectorCacheMetadata } from '@/cache/types';
import type { Community, Table } from '@/collaborative/types';
import { CollabVectorLayer } from '@/layers/CollabVectorLayer';
import type { CollabVectorLayerOptions } from '@/layers/types';
import CollabVectorSource from '@/sources/CollabVectorSource';
import { MemoryCacheStorage } from '../../helpers/memoryCacheStorage';

function createApiClient(user: unknown = { communities: [{ id: 5, name: 'Guichet', active: true }] }) {
  return {
    getUser: vi.fn(async () => ({ data: user })),
  };
}

function createManager(user?: unknown) {
  const storage = new MemoryCacheStorage();
  const apiClient = createApiClient(user);
  const manager = new VectorCacheManager(storage, apiClient as unknown as ApiClient);
  return { manager, storage, apiClient };
}

function createTable(values: Partial<Table> = {}): Table {
  return {
    id: 1,
    database: 'bdtopo',
    databaseId: 10,
    name: 'troncon',
    title: 'Tronçons de route',
    wfs: 'https://collaboratif.test/gcms/wfs/bdtopo',
    geometryName: 'geometrie',
    columns: {
      geometrie: { name: 'geometrie', type: 'geometry', crs: 'EPSG:4326' },
    },
    ...values,
  };
}

function createLayer(values: Partial<CollabVectorLayerOptions> = {}): CollabVectorLayerOptions {
  return {
    database: 'bdtopo',
    name: 'troncon',
    url: 'https://collaboratif.test/gcms/wfs/bdtopo',
    client: createApiClient() as unknown as ApiClient,
    table: createTable(),
    ...values,
  };
}

function createCache(values: Partial<VectorCacheMetadata> = {}): VectorCacheMetadata {
  return {
    id: '1',
    name: 'Paris',
    type: 'vector',
    created: new Date(2026, 0, 1),
    modified: new Date(2026, 0, 1),
    size: 0,
    id_guichet: 5,
    nom: 'Paris',
    layers: [createLayer()],
    extent: createEmpty(),
    ...values,
  };
}

function community(id: number): Community {
  return { id, name: `Guichet ${id}` };
}

// Reads the features of a source the way OpenLayers does, and waits for the end of the loading.
function loadSource(source: CollabVectorSource, extent: Extent): Promise<Feature[]> {
  return new Promise((resolve, reject) => {
    source.loaderFn(extent, 10, 'EPSG:3857', resolve, () => reject(new Error('Loading failed')));
  });
}

// The tile of zoom 14 that holds the centre of Paris, in Web Mercator.
const TILE_ZOOM = 14;
const TILE_GRID = createXYZ({ tileSize: 256, minZoom: TILE_ZOOM, maxZoom: TILE_ZOOM });
const PARIS_TILE = TILE_GRID.getTileCoordForCoordAndZ([261600, 6250000], TILE_ZOOM);
const PARIS_TILE_EXTENT = TILE_GRID.getTileCoordExtent(PARIS_TILE);

describe('VectorCacheManager', () => {
  describe('getLayerCacheNamespace', () => {
    it('builds the namespace from the community, the cache, the database and the table', () => {
      const { manager } = createManager();

      const namespace = manager.getLayerCacheNamespace({ id: '2', id_guichet: 5 }, createLayer());

      expect(namespace).toBe('vector-cache-5-2-bdtopo-troncon');
    });

    it('keeps the namespace of the layer, trimmed', () => {
      const { manager } = createManager();

      const namespace = manager.getLayerCacheNamespace(
        { id: '2', id_guichet: 5 },
        createLayer({ cacheNamespace: '  offline-zone-paris  ' }),
      );

      expect(namespace).toBe('offline-zone-paris');
    });

    it('builds the namespace when the namespace of the layer is blank', () => {
      const { manager } = createManager();

      const namespace = manager.getLayerCacheNamespace({ id: '2', id_guichet: 5 }, createLayer({ cacheNamespace: '   ' }));

      expect(namespace).toBe('vector-cache-5-2-bdtopo-troncon');
    });

    it('replaces the characters that a file name cannot hold', () => {
      const { manager } = createManager();

      const namespace = manager.getLayerCacheNamespace(
        { id: '2', id_guichet: 5 },
        createLayer({ cacheNamespace: 'offline:5/troncon?' }),
      );

      expect(namespace).toBe('offline_5_troncon_');
    });
  });

  describe('getLayerFeatureCacheKeys', () => {
    it('returns the database:table key when the layer has no namespace and the table no tile zoom', () => {
      const { manager } = createManager();

      const keys = manager.getLayerFeatureCacheKeys(createCache({ extents: [PARIS_TILE_EXTENT] }), createLayer());

      expect(keys).toEqual(['bdtopo:troncon']);
    });

    it('returns the namespace of the layer when the table has no tile zoom', () => {
      const { manager } = createManager();

      const keys = manager.getLayerFeatureCacheKeys(
        createCache({ extents: [PARIS_TILE_EXTENT] }),
        createLayer({ cacheNamespace: 'offline-paris' }),
      );

      expect(keys).toEqual(['offline-paris']);
    });

    it('adds one key per tile of the cache extent, at the tile zoom of the table', () => {
      const { manager } = createManager();
      const [, x, y] = PARIS_TILE;
      // An extent around the corner of four tiles.
      const corner: Extent = [PARIS_TILE_EXTENT[2] - 10, PARIS_TILE_EXTENT[3] - 10, PARIS_TILE_EXTENT[2] + 10, PARIS_TILE_EXTENT[3] + 10];

      const keys = manager.getLayerFeatureCacheKeys(
        createCache({ extent: corner }),
        createLayer({ cacheNamespace: 'offline-paris', table: createTable({ tileZoomLevel: TILE_ZOOM }) }),
      );

      expect(keys).toHaveLength(5);
      expect(keys).toEqual(expect.arrayContaining([
        'offline-paris',
        `offline-paris:14-${x}-${y}`,
        `offline-paris:14-${x + 1}-${y}`,
        `offline-paris:14-${x}-${y - 1}`,
        `offline-paris:14-${x + 1}-${y - 1}`,
      ]));
    });

    it('uses the list of extents of the cache rather than its single extent, without duplicate keys', () => {
      const { manager } = createManager();
      const [, x, y] = PARIS_TILE;
      const insideTile: Extent = [PARIS_TILE_EXTENT[0] + 1, PARIS_TILE_EXTENT[1] + 1, PARIS_TILE_EXTENT[0] + 2, PARIS_TILE_EXTENT[1] + 2];

      const keys = manager.getLayerFeatureCacheKeys(
        createCache({ extent: [0, 0, 1, 1], extents: [insideTile, insideTile] }),
        createLayer({ table: createTable({ tileZoomLevel: TILE_ZOOM }) }),
      );

      expect(keys).toEqual(['bdtopo:troncon', `bdtopo:troncon:14-${x}-${y}`]);
    });

    it('ignores the empty extent that a new cache starts with', () => {
      const { manager } = createManager();

      const keys = manager.getLayerFeatureCacheKeys(
        createCache({ extent: createEmpty() }),
        createLayer({ cacheNamespace: 'offline-paris', table: createTable({ tileZoomLevel: TILE_ZOOM }) }),
      );

      expect(keys).toEqual(['offline-paris']);
    });

    it('gives the key under which the source of the layer saves the features of a tile', () => {
      const { manager } = createManager();
      const layer = createLayer({ cacheNamespace: 'offline-paris', table: createTable({ tileZoomLevel: TILE_ZOOM }) });
      const source = new CollabVectorSource({
        client: layer.client,
        table: layer.table,
        cache: new MemoryCacheStorage(),
        cacheNamespace: 'offline-paris',
        tileZoom: TILE_ZOOM,
      });

      const [sourceKey] = source.getOfflineCacheKeys(PARIS_TILE_EXTENT, TILE_GRID.getResolution(TILE_ZOOM));
      const keys = manager.getLayerFeatureCacheKeys(createCache({ extents: [PARIS_TILE_EXTENT] }), layer);

      expect(keys).toContain(sourceKey);
    });
  });

  describe('getCacheLayers', () => {
    it('returns one group per cache of the community, with a layer per table and an extent layer', async () => {
      const { manager, storage } = createManager();
      const cache = createCache({ id: '3', nom: 'Paris' });
      await storage.saveMetadata('vector:cache:3', cache);

      const groups = await manager.getCacheLayers(community(5));

      expect(groups).toHaveLength(1);
      expect(groups[0].getProperties()).toMatchObject({
        title: 'Paris',
        name: '5-3',
        vectorCache: cache,
        baseLayer: true,
      });
      const layers = groups[0].getLayers().getArray();
      expect(layers).toHaveLength(2);
      expect(layers[0]).toBeInstanceOf(CollabVectorLayer);
      expect(layers[0].get('name')).toBe('bdtopo:troncon');
      expect(layers[1].get('title')).toBe('extent');
      expect(layers[1].get('displayInLayerSwitcher')).toBe(false);
    });

    it('leaves out the caches of the other communities', async () => {
      const { manager, storage } = createManager();
      await storage.saveMetadata('vector:cache:1', createCache({ id: '1', id_guichet: 5 }));
      await storage.saveMetadata('vector:cache:2', createCache({ id: '2', id_guichet: 8 }));

      const groups = await manager.getCacheLayers(community(8));

      expect(groups.map((group) => group.get('name'))).toEqual(['8-2']);
    });

    it('leaves out the layers without a table, and the caches left without any layer', async () => {
      const { manager, storage } = createManager();
      const layerWithoutTable = createLayer({ name: 'sans_table', table: undefined as unknown as Table });
      await storage.saveMetadata('vector:cache:1', createCache({ id: '1', layers: [layerWithoutTable, createLayer()] }));
      await storage.saveMetadata('vector:cache:2', createCache({ id: '2', layers: [layerWithoutTable] }));

      const groups = await manager.getCacheLayers(community(5));

      expect(groups).toHaveLength(1);
      expect(groups[0].getLayers().getArray().map((layer) => layer.get('title'))).toEqual(['Tronçons de route', 'extent']);
    });

    it('reads the features of a cached layer from the cache storage, offline', async () => {
      const { manager, storage } = createManager();
      const feature = new Feature(new Point([261600, 6250000]));
      await storage.saveFeatures('offline-paris', [feature]);
      await storage.saveMetadata('vector:cache:1', createCache({
        layers: [createLayer({ cacheUrl: 'bdtopo:troncon', cacheNamespace: 'offline-paris' })],
      }));
      const [group] = await manager.getCacheLayers(community(5));
      const layer = group.getLayers().item(0) as CollabVectorLayer;

      const features = await loadSource(layer.getSource()!, PARIS_TILE_EXTENT);

      expect(features).toEqual([feature]);
    });

    // legacyCacheFallback: false keeps an offline cache from showing the features saved under database:table
    // by the online map or by another offline cache of the same table.
    it('also reads the features saved under database:table by default', async () => {
      const { manager, storage } = createManager();
      await storage.saveFeatures('bdtopo:troncon', [new Feature(new Point([261600, 6250000]))]);
      await storage.saveMetadata('vector:cache:1', createCache({
        layers: [createLayer({ cacheUrl: 'bdtopo:troncon', cacheNamespace: 'offline-paris' })],
      }));
      const [group] = await manager.getCacheLayers(community(5));
      const layer = group.getLayers().item(0) as CollabVectorLayer;
      const loadFeatures = vi.spyOn(storage, 'loadFeatures');

      const features = await loadSource(layer.getSource()!, PARIS_TILE_EXTENT);

      expect(loadFeatures.mock.calls).toEqual([['offline-paris'], ['bdtopo:troncon']]);
      expect(features).toHaveLength(1);
    });

    it('reads only the features of its own namespace when legacyCacheFallback is false', async () => {
      const { manager, storage } = createManager();
      await storage.saveFeatures('bdtopo:troncon', [new Feature(new Point([261600, 6250000]))]);
      await storage.saveMetadata('vector:cache:1', createCache({
        layers: [createLayer({ cacheUrl: 'bdtopo:troncon', cacheNamespace: 'offline-paris', legacyCacheFallback: false })],
      }));
      const [group] = await manager.getCacheLayers(community(5));
      const layer = group.getLayers().item(0) as CollabVectorLayer;
      const loadFeatures = vi.spyOn(storage, 'loadFeatures');

      const features = await loadSource(layer.getSource()!, PARIS_TILE_EXTENT);

      expect(loadFeatures.mock.calls).toEqual([['offline-paris']]);
      expect(features).toEqual([]);
    });
  });

  describe('deleteCache', () => {
    it('deletes the features of every layer of the cache, then its metadata', async () => {
      const { manager, storage } = createManager();
      const cache = createCache({
        id: '1',
        extents: [PARIS_TILE_EXTENT],
        layers: [
          createLayer({ cacheNamespace: 'offline-routes', table: createTable({ tileZoomLevel: TILE_ZOOM }) }),
          createLayer({ name: 'batiment', cacheNamespace: 'offline-batiments' }),
        ],
      });
      const [, x, y] = PARIS_TILE;
      await storage.saveMetadata('vector:cache:1', cache);
      await storage.saveFeatures(`offline-routes:14-${x}-${y}`, [new Feature()]);
      await storage.saveFeatures('offline-batiments', [new Feature()]);

      await manager.deleteCache('1');

      expect(storage.features.size).toBe(0);
      expect(storage.metadata.has('vector:cache:1')).toBe(false);
    });

    it('keeps the features and the metadata of the other caches', async () => {
      const { manager, storage } = createManager();
      await storage.saveMetadata('vector:cache:1', createCache({ id: '1', layers: [createLayer({ cacheNamespace: 'offline-1' })] }));
      await storage.saveMetadata('vector:cache:2', createCache({ id: '2', layers: [createLayer({ cacheNamespace: 'offline-2' })] }));
      await storage.saveFeatures('offline-1', [new Feature()]);
      await storage.saveFeatures('offline-2', [new Feature()]);

      await manager.deleteCache('1');

      expect([...storage.features.keys()]).toEqual(['offline-2']);
      expect([...storage.metadata.keys()]).toEqual(['vector:cache:2']);
    });

    it('goes on with the next layers and deletes the metadata when the features of a layer cannot be deleted', async () => {
      const { manager, storage } = createManager();
      await storage.saveMetadata('vector:cache:1', createCache({
        layers: [createLayer({ cacheNamespace: 'offline-1' }), createLayer({ cacheNamespace: 'offline-2' })],
      }));
      await storage.saveFeatures('offline-2', [new Feature()]);
      vi.spyOn(storage, 'deleteFeatures').mockRejectedValueOnce(new Error('Disk error'));
      const consoleError = vi.spyOn(console, 'error').mockImplementation(() => {});

      await manager.deleteCache('1');

      expect(storage.features.has('offline-2')).toBe(false);
      expect(storage.metadata.has('vector:cache:1')).toBe(false);
      expect(consoleError).toHaveBeenCalledOnce();
    });

    it('does nothing for an unknown cache', async () => {
      const { manager, storage } = createManager();
      const deleteMetadata = vi.spyOn(storage, 'deleteMetadata');

      await manager.deleteCache('404');

      expect(deleteMetadata).not.toHaveBeenCalled();
    });
  });

  describe('addCache', () => {
    it('does nothing without layers', async () => {
      const { manager, storage, apiClient } = createManager();

      await manager.addCache('Paris', []);

      expect(apiClient.getUser).not.toHaveBeenCalled();
      expect(storage.metadata.size).toBe(0);
    });

    it('saves the cache for the active community of the user, with a namespace for each layer', async () => {
      const { manager, storage } = createManager({
        communities: [{ id: 3, active: false }, { id: 5, active: true }],
      });
      const layer = createLayer();

      await manager.addCache('Paris', [layer]);

      expect(storage.metadata.get('vector:cache:1')).toEqual({
        id: '1',
        name: 'Paris',
        nom: 'Paris',
        type: 'vector',
        created: expect.any(Date),
        modified: expect.any(Date),
        size: 0,
        id_guichet: 5,
        layers: [{ ...layer, cacheNamespace: 'vector-cache-5-1-bdtopo-troncon' }],
        extent: createEmpty(),
        projection: 'EPSG:3857',
      });
    });

    it('keeps the namespace given with a layer', async () => {
      const { manager, storage } = createManager();

      await manager.addCache('Paris', [createLayer({ cacheNamespace: 'offline-paris' })]);

      const cache = storage.metadata.get('vector:cache:1') as VectorCacheMetadata;
      expect(cache.layers[0].cacheNamespace).toBe('offline-paris');
    });

    it('gives the new cache the number after the highest existing one', async () => {
      const { manager, storage } = createManager();
      await storage.saveMetadata('vector:cache:1', createCache({ id: '1' }));
      await storage.saveMetadata('vector:cache:7', createCache({ id: '7' }));

      await manager.addCache('Lyon', [createLayer()]);

      expect(storage.metadata.get('vector:cache:8')).toMatchObject({ id: '8', name: 'Lyon' });
    });

    it('refuses to add a cache without a user', async () => {
      const { manager, storage } = createManager(null);

      await expect(manager.addCache('Paris', [createLayer()])).rejects.toThrow('User not found');
      expect(storage.metadata.size).toBe(0);
    });

    it('refuses to add a cache when the user has no active community', async () => {
      const { manager, storage } = createManager({ communities: [{ id: 5, active: false }] });

      await expect(manager.addCache('Paris', [createLayer()])).rejects.toThrow('Guichet not found');
      expect(storage.metadata.size).toBe(0);
    });
  });
});
