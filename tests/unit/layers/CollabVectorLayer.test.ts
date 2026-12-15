import { beforeEach, describe, expect, it, vi } from 'vitest';
import View from 'ol/View';
import { get as getProjection } from 'ol/proj';
import { createDefaultStyle } from 'ol/style/Style';

import { CollabVectorLayer } from '@/layers/CollabVectorLayer';
import CollabVectorSource from '@/sources/CollabVectorSource';
import type { CollabVectorLayerOptions } from '@/layers/types';
import type { CollabVectorSourceOptions } from '@/sources/types';
import { asApiClient, createCollabClient, tableWith } from '../../helpers/collabClient';

function createLayer(values: Partial<CollabVectorLayerOptions> = {}, sourceOptions?: Partial<CollabVectorSourceOptions>) {
  const client = createCollabClient();
  const layer = new CollabVectorLayer({
    database: 'bduni',
    name: 'troncon_de_route',
    url: 'https://espacecollaboratif.ign.fr/gcms/database/bduni/feature-type/troncon_de_route/wfs',
    client: asApiClient(client),
    table: tableWith(),
    ...values,
  }, sourceOptions);
  return { layer, client };
}

/** The resolution of the map at a zoom level, in Web Mercator. */
function resolutionAtZoom(zoom: number): number {
  return new View({ zoom }).getResolution()!;
}

describe('CollabVectorLayer', () => {
  beforeEach(() => {
    // Node has no localStorage, where the source of the layer looks for its draft.
    vi.stubGlobal('localStorage', { getItem: () => null, setItem: () => {} });
  });

  describe('constructor', () => {
    it('names the layer after its database and its table, and takes the title of the table', () => {
      const { layer } = createLayer();

      expect(layer.get('name')).toBe('bduni:troncon_de_route');
      expect(layer.get('title')).toBe('Tronçons de route');
    });

    it('keeps the database, the address and the render mode, image by default', () => {
      const { layer } = createLayer();
      const { layer: vectorLayer } = createLayer({ renderMode: 'vector' });

      expect(layer.get('database')).toBe('bduni');
      expect(layer.get('url')).toBe('https://espacecollaboratif.ign.fr/gcms/database/bduni/feature-type/troncon_de_route/wfs');
      expect(layer.get('renderMode')).toBe('image');
      expect(vectorLayer.get('renderMode')).toBe('vector');
    });

    it('creates a collaborative source that loads the table with the client of the layer', () => {
      const table = tableWith();
      const { layer, client } = createLayer({ table });

      const source = layer.getSource()!;
      source.loadFeatures([100, 100, 200, 200], 1, getProjection('EPSG:3857')!);

      expect(source).toBeInstanceOf(CollabVectorSource);
      expect(source.getTable()).toBe(table);
      expect(client.doRequest).toHaveBeenCalledWith(table.wfs, 'get', null, expect.any(Object));
    });

    it('gives the source the options of the source, the cache namespace and the legacy fallback', () => {
      const { layer } = createLayer(
        { cacheNamespace: 'communaute-5', legacyCacheFallback: false },
        { tileZoom: 13, maxFeatures: 300 },
      );

      const source = layer.getSource()!;
      expect(source.getOfflineCacheKeys([100, 100, 200, 200], 1)).toEqual(['communaute-5:13-4096-4095', 'communaute-5']);
      expect(source.getWFSParams([100, 100, 200, 200], 'EPSG:3857').maxFeatures).toBe(300);
      expect(source.localProperties.legacyCacheFallback).toBe(false);
    });

    it('works offline by default when it has a cache address', () => {
      const { layer } = createLayer({ cacheUrl: 'bduni:troncon_de_route' });
      const { layer: onlineLayer } = createLayer({ cacheUrl: 'bduni:troncon_de_route' }, { online: true });

      expect(layer.get('cache')).toBe(true);
      expect(layer.getSource()!.localProperties.online).toBe(false);
      expect(onlineLayer.getSource()!.localProperties.online).toBe(true);
    });

    it('stays online with a cache namespace only', () => {
      const { layer } = createLayer({ cacheNamespace: 'communaute-5' });
      const { layer: layerWithoutCache } = createLayer();

      expect(layer.get('cache')).toBe(true);
      expect(layer.getSource()!.localProperties.online).toBe(true);
      expect(layerWithoutCache.get('cache')).toBeUndefined();
    });

    it('lets checkSourceOptions change the options of the source before it is created', () => {
      const table = tableWith();
      const checkSourceOptions = vi.fn((_layer: CollabVectorLayer, sourceOptions: CollabVectorSourceOptions) => {
        sourceOptions.maxFeatures = 10;
      });

      const { layer } = createLayer({ table, checkSourceOptions });

      expect(checkSourceOptions).toHaveBeenCalledWith(layer, expect.objectContaining({ table }), table);
      expect(layer.getSource()!.getWFSParams([100, 100, 200, 200], 'EPSG:3857').maxFeatures).toBe(10);
    });

    it('gives the styler the client of the layer to read the symbols, unless the source options have their own', () => {
      const checkSourceOptions = vi.fn();
      const ownUserManager = { apiClient: { getDocument: vi.fn() } };

      const { client } = createLayer({ checkSourceOptions });
      createLayer({ checkSourceOptions }, { userManager: ownUserManager });

      expect(checkSourceOptions.mock.calls[0][1].userManager).toEqual({ apiClient: client });
      expect(checkSourceOptions.mock.calls[1][1].userManager).toBe(ownUserManager);
    });

    it('styles the features with the style of the table', () => {
      const { layer } = createLayer();

      expect(layer.getStyle()).toBeTypeOf('function');
      expect(layer.getStyle()).not.toBe(createDefaultStyle);
    });

    it('reads the style conditions written as JSON text, and leaves the others as they are', () => {
      const table = tableWith({
        style: { id: 1, children: [{ condition: '{"nature":"Route"}' }, { condition: 'not json' }] as any },
        styles: [{ id: 2, children: [{ condition: '{"importance":1}' }] as any }],
      });

      createLayer({ table });

      expect(table.style!.children!.map((child) => child.condition)).toEqual([{ nature: 'Route' }, 'not json']);
      expect(table.styles![1].children![0].condition).toEqual({ importance: 1 });
    });

    it('adds the style of the table at the start of its styles when they do not include it', () => {
      const style = { id: 1, name: 'Par nature' };
      const otherStyle = { id: 2, name: 'Par importance' };
      const table = tableWith({ style, styles: [otherStyle] });
      const tableWithItsStyle = tableWith({ style, styles: [otherStyle, { id: 1, name: 'Par nature' }] });

      createLayer({ table });
      createLayer({ table: tableWithItsStyle });

      expect(table.styles).toEqual([style, otherStyle]);
      expect(tableWithItsStyle.styles).toHaveLength(2);
    });

    it('hides the layer beyond the maximum zoom level of the table', () => {
      const { layer } = createLayer({ table: tableWith({ maxZoomLevel: 18 }) });
      const { layer: layerUpToZoom20 } = createLayer({ table: tableWith({ maxZoomLevel: 20 }) });

      expect(layer.getMinResolution()).toBe(resolutionAtZoom(18));
      expect(layerUpToZoom20.getMinResolution()).toBe(0);
    });

    it('hides the layer below the minimum zoom level of the table, and never below zoom level 4', () => {
      const { layer } = createLayer({ table: tableWith({ minZoomLevel: 10 }) });
      const { layer: layerFromZoom0 } = createLayer({ table: tableWith({ minZoomLevel: 0 }) });

      // One more unit, so the layer is still shown at the minimum zoom level itself.
      expect(layer.getMaxResolution()).toBe(resolutionAtZoom(10) + 1);
      expect(layerFromZoom0.getMaxResolution()).toBe(resolutionAtZoom(4) + 1);
    });
  });

  describe('createSource', () => {
    it('replaces the source for another table and announces it with a ready event', () => {
      const { layer, client } = createLayer();
      const otherTable = tableWith({ name: 'batiment', title: 'Bâtiments' });
      const readyEvents: any[] = [];
      layer.addEventListener('ready', (event) => {
        readyEvents.push(event);
      });

      layer.createSource(
        { database: 'bduni', name: 'batiment', url: '', client: asApiClient(client), table: otherTable },
        {},
        otherTable,
      );

      expect(layer.getTable()).toBe(otherTable);
      expect(layer.get('title')).toBe('Bâtiments');
      expect(readyEvents).toHaveLength(1);
      expect(readyEvents[0].source).toBe(layer.getSource());
    });
  });

  describe('getTable', () => {
    it('gives the table and its style once the source is ready', () => {
      const table = tableWith({ style: { id: 1, name: 'Par nature' } });
      const { layer } = createLayer({ table });

      expect(layer.isReady()).toBe(true);
      expect(layer.getTable()).toBe(table);
      expect(layer.getFeatureStyle()).toBe(table.style);
    });

    it('gives nothing without a source', () => {
      const { layer } = createLayer();

      layer.setSource(null);

      expect(layer.isReady()).toBe(false);
      expect(layer.getTable()).toBeUndefined();
      expect(layer.getFeatureStyle()).toBeUndefined();
    });
  });

  describe('setOnline', () => {
    it('switches the source offline and loads it again', () => {
      const { layer } = createLayer();
      const source = layer.getSource()!;
      const reloads: unknown[] = [];
      source.addEventListener('reload', (event) => {
        reloads.push(event);
      });

      layer.setOnline(false);

      expect(source.localProperties.online).toBe(false);
      expect(reloads).toHaveLength(1);
    });

    it('does nothing without a source', () => {
      const { layer } = createLayer();
      layer.setSource(null);

      expect(() => layer.setOnline(false)).not.toThrow();
    });
  });
});
