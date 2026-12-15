import { afterEach, describe, expect, it, vi } from 'vitest';
import type { Extent } from 'ol/extent';
import TileLayer from 'ol/layer/Tile';
import XYZ from 'ol/source/XYZ';

import { TileCache } from '@/cache/TileCache';

// The query string stands for the key of the Geoportail URLs: the estimate adds its own parameter after it.
const TILE_URL = 'https://tiles.test/{z}/{x}/{y}.png?apikey=test';

// 2 km around the origin of Web Mercator: the four tiles that meet there, from zoom 1.
const AROUND_ORIGIN: Extent = [-1000, -1000, 1000, 1000];

function createTileCache(options: Record<string, unknown> = {}) {
  const source = new XYZ({ url: TILE_URL });
  const layer = new TileLayer({ source });
  const cache = new TileCache(layer, options);
  return { cache, layer, source };
}

// Collects the events of a save: the tiles to save, and the number of tiles announced at the end.
function listenToSave(cache: TileCache) {
  const events = { started: 0, tiles: [] as { id: string; url: string }[], endLength: undefined as number | undefined };
  cache.on('savestart' as any, () => { events.started++; });
  cache.on('save' as any, (event: any) => { events.tiles.push({ id: event.id, url: event.url }); });
  cache.on('saveend' as any, (event: any) => { events.endLength = event.length; });
  return events;
}

function tileResponse(body: string, headers: Record<string, string> = {}) {
  return new Response(body, { status: 200, headers });
}

describe('TileCache', () => {
  afterEach(() => {
    vi.useRealTimers();
  });

  describe('constructor', () => {
    it('starts with no tile, no extent and the whole zoom range', () => {
      const { cache } = createTileCache();

      expect(cache.getLength()).toBe(0);
      expect(cache.getExtent()).toEqual([]);
      expect(cache.getMinZoom()).toBe(0);
      expect(cache.getMaxZoom()).toBe(22);
      expect(cache.isReadOnly()).toBe(false);
    });

    it('is read-only with the read option', () => {
      const { cache } = createTileCache({ read: true });

      expect(cache.isReadOnly()).toBe(true);
    });
  });

  describe('writeTile', () => {
    it('announces the tile to save', () => {
      const { cache } = createTileCache();
      const events = listenToSave(cache);

      cache.writeTile('15-11000-16000', 'https://tiles.test/15/16000/11000.png');

      expect(events.tiles).toEqual([{ id: '15-11000-16000', url: 'https://tiles.test/15/16000/11000.png' }]);
    });
  });

  describe('saveTile', () => {
    it('announces each tile of the extent for each zoom, between a start and an end', async () => {
      const { cache } = createTileCache();
      const events = listenToSave(cache);

      await cache.saveTile(0, 2, AROUND_ORIGIN);

      expect(events.started).toBe(1);
      expect(events.tiles).toHaveLength(9);
      expect(events.endLength).toBe(9);
      expect(cache.getLength()).toBe(9);
      expect(cache.getExtent()).toEqual(AROUND_ORIGIN);
    });

    // The tile ids follow the legacy Cordova cache: zoom-y-x.
    it('names each tile zoom-y-x and gives the url of the tile', async () => {
      const { cache } = createTileCache();
      const events = listenToSave(cache);

      await cache.saveTile(1, 1, AROUND_ORIGIN);

      expect(events.tiles).toEqual([
        { id: '1-0-0', url: 'https://tiles.test/1/0/0.png?apikey=test' },
        { id: '1-0-1', url: 'https://tiles.test/1/1/0.png?apikey=test' },
        { id: '1-1-0', url: 'https://tiles.test/1/0/1.png?apikey=test' },
        { id: '1-1-1', url: 'https://tiles.test/1/1/1.png?apikey=test' },
      ]);
    });

    it('counts the tiles of an extent inside a single tile once per zoom', async () => {
      const { cache } = createTileCache();
      const insideOneTile: Extent = [1000, 1000, 2000, 2000];

      await cache.saveTile(3, 6, insideOneTile);

      expect(cache.getLength()).toBe(4);
    });

    it('counts the tiles without announcing them in estimate mode', async () => {
      const { cache } = createTileCache({ estimate: true });
      const events = listenToSave(cache);

      await cache.saveTile(0, 2, AROUND_ORIGIN);

      expect(cache.getLength()).toBe(9);
      expect(events).toEqual({ started: 0, tiles: [], endLength: undefined });
    });

    it('does nothing without a zoom', async () => {
      const { cache } = createTileCache();
      const events = listenToSave(cache);

      await cache.saveTile(undefined as unknown as number, 2, AROUND_ORIGIN);

      expect(cache.getLength()).toBe(0);
      expect(events.started).toBe(0);
    });
  });

  describe('estimateSize', () => {
    it('estimates the size in MB from the Content-Length of a sample tile', async () => {
      const { cache } = createTileCache();
      vi.stubGlobal('fetch', vi.fn(async () => tileResponse('tile', { 'Content-Length': String(512 * 1024) })));

      const estimate = await cache.estimateSize(0, 2, AROUND_ORIGIN);

      expect(estimate).toMatchObject({ length: 9, size: 4.5 });
    });

    it('estimates the size from the body of the sample tile without Content-Length', async () => {
      const { cache } = createTileCache();
      vi.stubGlobal('fetch', vi.fn(async () => tileResponse('x'.repeat(256 * 1024))));

      const estimate = await cache.estimateSize(1, 1, AROUND_ORIGIN);

      expect(estimate).toMatchObject({ length: 4, size: 1 });
    });

    it('estimates the download time from the time of the sample request', async () => {
      vi.useFakeTimers();
      const { cache } = createTileCache();
      vi.stubGlobal('fetch', vi.fn(async () => {
        vi.advanceTimersByTime(30);
        return tileResponse('tile');
      }));

      const estimate = await cache.estimateSize(1, 1, AROUND_ORIGIN);

      expect(estimate.time).toBe(4 * 30);
    });

    it('asks for the tile at the centre of the extent at the lowest zoom, never from the browser cache', async () => {
      vi.useFakeTimers({ now: 1_700_000_000_000 });
      const { cache } = createTileCache();
      const fetchMock = vi.fn(async (_url: string, _init?: RequestInit) => tileResponse('tile'));
      vi.stubGlobal('fetch', fetchMock);

      await cache.estimateSize(1, 2, AROUND_ORIGIN);

      expect(fetchMock).toHaveBeenCalledWith(
        'https://tiles.test/1/1/1.png?apikey=test&dtime=1700000000000',
        { method: 'GET', headers: {} },
      );
    });

    it('sends the authentication of the options as Basic authorization', async () => {
      // Built with btoa() rather than written encoded: GitHub reports an encoded Basic header as a leaked secret.
      const authentication = btoa('jean:secret');
      const { cache } = createTileCache({ authentication });
      const fetchMock = vi.fn(async (_url: string, _init?: RequestInit) => tileResponse('tile'));
      vi.stubGlobal('fetch', fetchMock);

      await cache.estimateSize(1, 1, AROUND_ORIGIN);

      expect(fetchMock.mock.calls[0][1]?.headers).toEqual({ Authorization: `Basic ${authentication}` });
    });

    it('returns the tile count with no size when the sample tile is refused', async () => {
      const { cache } = createTileCache();
      vi.stubGlobal('fetch', vi.fn(async () => new Response('Forbidden', { status: 403 })));

      expect(await cache.estimateSize(1, 1, AROUND_ORIGIN)).toEqual({ length: 4, size: 0 });
    });

    it('returns the tile count with no size when the network fails', async () => {
      const { cache } = createTileCache();
      vi.stubGlobal('fetch', vi.fn(async () => { throw new TypeError('Network down'); }));

      expect(await cache.estimateSize(1, 1, AROUND_ORIGIN)).toEqual({ length: 4, size: 0 });
    });

    it('returns no tile and asks nothing when the zoom range is empty', async () => {
      const { cache } = createTileCache();
      const fetchMock = vi.fn();
      vi.stubGlobal('fetch', fetchMock);

      expect(await cache.estimateSize(3, 2, AROUND_ORIGIN)).toEqual({ length: 0, size: 0 });
      expect(fetchMock).not.toHaveBeenCalled();
    });

    it('announces no tile, then lets the next save announce its tiles', async () => {
      const { cache } = createTileCache();
      vi.stubGlobal('fetch', vi.fn(async () => tileResponse('tile')));
      const events = listenToSave(cache);

      await cache.estimateSize(0, 2, AROUND_ORIGIN);
      expect(events).toEqual({ started: 0, tiles: [], endLength: undefined });
      expect(cache.getLength()).toBe(0);

      await cache.saveTile(1, 1, AROUND_ORIGIN);
      expect(events.tiles).toHaveLength(4);
    });
  });

  describe('restore', () => {
    it('limits the layer to the extent, from three zooms below the lowest cached zoom', () => {
      const { cache, layer, source } = createTileCache();

      cache.restore(10, AROUND_ORIGIN);

      expect(layer.getExtent()).toEqual(AROUND_ORIGIN);
      expect(layer.getMaxResolution()).toBe(source.getTileGrid()!.getResolution(7));
    });

    it('does not limit the resolution when the lowest cached zoom is below 3', () => {
      const { cache, layer } = createTileCache();

      cache.restore(2, AROUND_ORIGIN);

      expect(layer.getMaxResolution()).toBe(Infinity);
    });

    it('refreshes the source', () => {
      const { cache, source } = createTileCache();
      const refresh = vi.spyOn(source, 'refresh');

      cache.restore(10, AROUND_ORIGIN);

      expect(refresh).toHaveBeenCalledOnce();
    });
  });
});
