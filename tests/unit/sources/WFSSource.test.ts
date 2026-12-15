// @vitest-environment jsdom
// The source reads the XML answers of the service (GML, exception reports, capabilities) with the DOMParser of the browser.
import { afterEach, describe, expect, it, vi } from 'vitest';
import Feature from 'ol/Feature';
import { Point } from 'ol/geom';
import { fromLonLat, get as getProjection, transformExtent } from 'ol/proj';

import WFSSource from '@/sources/WFSSource';
import type { WFSSourceOptions } from '@/sources/types';
import {
  SERVICE_URL,
  exceptionReport,
  featureCollection,
  geoserviceWith,
  pointFeature,
  requestedHeaders,
  requestedUrl,
  stubFetch,
} from '../../helpers/wfs';

// The map is in WGS84 in most tests, so the extent sent to the service is the extent given.
const WGS84 = getProjection('EPSG:4326')!;
const PARIS = [2.3, 48.8, 2.4, 48.9];
const LYON = [4.8, 45.7, 4.9, 45.8];
const RESOLUTION = 0.0001;

function createSource(options: Partial<WFSSourceOptions> = {}, cache?: unknown) {
  return new WFSSource({ geoservice: geoserviceWith({}), ...options }, cache);
}

/** A cache of features kept in memory, like the one the application gives for the offline mode. */
function createFeatureCache() {
  const saved = new Map<string, Feature[]>();
  return {
    saveFeatures: vi.fn(async (key: string, features: Feature[]) => {
      saved.set(key, features);
    }),
    loadFeatures: vi.fn(async (key: string) => saved.get(key) ?? []),
  };
}

function listen(source: WFSSource, type: string) {
  const listener = vi.fn();
  source.addEventListener(type, listener);
  return listener;
}

/** The parameters of a URL, as an object. */
function queryOf(url: URL): Record<string, string> {
  const query: Record<string, string> = {};
  url.searchParams.forEach((value, key) => {
    query[key] = value;
  });
  return query;
}

function featureIds(source: WFSSource) {
  return source.getFeatures().map((feature) => feature.getId());
}

function capabilities(...typeNames: string[]): Response {
  const featureTypes = typeNames
    .map((name) => `<wfs:FeatureType><wfs:Name>${name}</wfs:Name></wfs:FeatureType>`)
    .join('');
  return new Response(
    `<wfs:WFS_Capabilities xmlns:wfs="http://www.opengis.net/wfs/2.0"><wfs:FeatureTypeList>${featureTypes}</wfs:FeatureTypeList></wfs:WFS_Capabilities>`,
  );
}

const GML_COMMUNES = `<wfs:FeatureCollection xmlns:wfs="http://www.opengis.net/wfs" xmlns:gml="http://www.opengis.net/gml" xmlns:topo="http://topo">
  <gml:featureMember>
    <topo:commune gml:id="commune.1">
      <topo:nom>Paris</topo:nom>
      <topo:geometrie><gml:Point><gml:pos>2.35 48.85</gml:pos></gml:Point></topo:geometrie>
    </topo:commune>
  </gml:featureMember>
</wfs:FeatureCollection>`;

describe('WFSSource', () => {
  afterEach(() => {
    vi.useRealTimers();
  });

  describe('constructor', () => {
    it('reads the settings of the service from the geoservice', () => {
      const source = createSource();

      expect(source.get('url')).toBe(SERVICE_URL);
      expect(source.get('typename')).toBe('BDTOPO_V3:commune');
      expect(source.get('version')).toBe('2.0.0');
      expect(source.get('format')).toBe('GeoJSON');
      expect(source.get('projection')).toBe('EPSG:4326');
    });

    it('takes the version, the format and the CRS given', () => {
      const source = createSource({
        geoservice: geoserviceWith({ version: '1.1.0', format: 'GML3' }),
        srs: 'EPSG:2154',
      });

      expect(source.get('version')).toBe('1.1.0');
      expect(source.get('format')).toBe('GML3');
      expect(source.get('projection')).toBe('EPSG:2154');
    });

    it('takes the type name with its namespace from the service URL when the layer has none', () => {
      const source = createSource({
        geoservice: geoserviceWith({ url: `${SERVICE_URL}?typeName=BDTOPO_V3:commune`, layers: 'commune' }),
      });

      expect(source.get('typename')).toBe('BDTOPO_V3:commune');
    });

    it('loads by tiles of the zoom given', () => {
      const source = createSource({ tileZoom: 16 });

      expect(source.localProperties.tiled).toBe(true);
      expect(source.localProperties.tileGrid.getMinZoom()).toBe(16);
      expect(source.localProperties.tileGrid.getMaxZoom()).toBe(16);
    });
  });

  describe('getCachePath', () => {
    it('names the cache after the domain of the service and the layer', () => {
      expect(createSource().getCachePath()).toBe('data_geopf_fr/BDTOPO_V3:commune');
    });
  });

  describe('getFileCacheName', () => {
    it('names a cache file only for a layer loaded once', () => {
      expect(createSource().getFileCacheName()).toBe('');
      expect(createSource({ once: true }).getFileCacheName()).toBe('data_geopf_fr/BDTOPO_V3:commune.cache');
    });
  });

  describe('setAuthentication', () => {
    it('sends the access token as a bearer token', async () => {
      const fetchMock = stubFetch(() => featureCollection());
      const source = createSource({ accessToken: ' abc ' });

      await source.loadFromCache(PARIS, RESOLUTION, WGS84);

      expect(requestedHeaders(fetchMock).Authorization).toBe('Bearer abc');
    });

    it('sends the access token with the token type given', async () => {
      const fetchMock = stubFetch(() => featureCollection());
      const source = createSource({ accessToken: 'abc', tokenType: 'Token' });

      await source.loadFromCache(PARIS, RESOLUTION, WGS84);

      expect(requestedHeaders(fetchMock).Authorization).toBe('Token abc');
    });

    it('sends the username and the password as basic credentials', async () => {
      const fetchMock = stubFetch(() => featureCollection());
      const source = createSource({ username: 'jean', password: 'secret' });

      await source.loadFromCache(PARIS, RESOLUTION, WGS84);

      expect(requestedHeaders(fetchMock).Authorization).toBe(`Basic ${btoa('jean:secret')}`);
    });

    it('prefers the access token to the username and the password', async () => {
      const fetchMock = stubFetch(() => featureCollection());
      const source = createSource({ username: 'jean', password: 'secret', accessToken: 'abc' });

      await source.loadFromCache(PARIS, RESOLUTION, WGS84);

      expect(requestedHeaders(fetchMock).Authorization).toBe('Bearer abc');
    });

    it.each([
      ['an empty username and password', '', ''],
      ['no password', 'jean', ''],
      ['no username', '', 'secret'],
    ])('sends no credentials with %s', async (_name, username, password) => {
      const fetchMock = stubFetch(() => featureCollection());
      const source = createSource({ username: 'jean', password: 'secret' });

      source.setAuthentication(username, password);
      await source.loadFromCache(PARIS, RESOLUTION, WGS84);

      expect(requestedHeaders(fetchMock).Authorization).toBeUndefined();
      expect(requestedHeaders(fetchMock)['cache-control']).toBe('no-cache');
    });

    it('replaces the access token by the credentials given after', async () => {
      const fetchMock = stubFetch(() => featureCollection());
      const source = createSource({ accessToken: 'abc' });

      source.setAuthentication('jean', 'secret');
      await source.loadFromCache(PARIS, RESOLUTION, WGS84);

      expect(requestedHeaders(fetchMock).Authorization).toBe(`Basic ${btoa('jean:secret')}`);
    });
  });

  // Despite its name, loadFromCache runs the whole loader of the source: the cache first, then the service.
  describe('loadFromCache', () => {
    describe('from the service', () => {
      it('asks the service for the features of the extent, in GeoJSON', async () => {
        const fetchMock = stubFetch(() => featureCollection());
        const source = createSource();

        await source.loadFromCache(PARIS, RESOLUTION, WGS84);

        const url = requestedUrl(fetchMock);
        expect(`${url.origin}${url.pathname}`).toBe(SERVICE_URL);
        expect(queryOf(url)).toEqual({
          service: 'WFS',
          version: '2.0.0',
          request: 'GetFeature',
          typeNames: 'BDTOPO_V3:commune',
          srsName: 'EPSG:4326',
          bbox: '2.3,48.8,2.4,48.9,EPSG:4326',
          outputFormat: 'application/json',
        });
      });

      it('asks for the extent in the CRS of the service', async () => {
        const fetchMock = stubFetch(() => featureCollection());
        const source = createSource();
        const mapExtent = transformExtent(PARIS, 'EPSG:4326', 'EPSG:3857');

        await source.loadFromCache(mapExtent, 10, getProjection('EPSG:3857')!);

        const bbox = requestedUrl(fetchMock).searchParams.get('bbox')!.split(',');
        PARIS.forEach((value, index) => {
          expect(Number(bbox[index])).toBeCloseTo(value, 6);
        });
        expect(bbox[4]).toBe('EPSG:4326');
      });

      it('adds the features to the source, in the projection of the map', async () => {
        stubFetch(() => featureCollection(
          pointFeature('commune.1', [2.35, 48.85], { nom: 'Paris' }),
          pointFeature('commune.2', [2.36, 48.86], { nom: 'Paris 2' }),
        ));
        const source = createSource();

        await source.loadFromCache(transformExtent(PARIS, 'EPSG:4326', 'EPSG:3857'), 10, getProjection('EPSG:3857')!);

        expect(featureIds(source)).toEqual(['commune.1', 'commune.2']);
        const paris = source.getFeatureById('commune.1')!;
        expect(paris.get('nom')).toBe('Paris');
        const [x, y] = (paris.getGeometry() as Point).getCoordinates();
        const [expectedX, expectedY] = fromLonLat([2.35, 48.85]);
        expect(x).toBeCloseTo(expectedX, 4);
        expect(y).toBeCloseTo(expectedY, 4);
      });

      it('keeps the parameters of the service URL that are not WFS parameters', async () => {
        const fetchMock = stubFetch(() => featureCollection());
        const source = createSource({
          geoservice: geoserviceWith({ url: `${SERVICE_URL}?apikey=KEY&SERVICE=WMS&REQUEST=GetCapabilities` }),
        });

        await source.loadFromCache(PARIS, RESOLUTION, WGS84);

        const url = requestedUrl(fetchMock);
        expect(url.searchParams.get('apikey')).toBe('KEY');
        expect(url.searchParams.has('SERVICE')).toBe(false);
        expect(url.searchParams.has('REQUEST')).toBe(false);
        expect(url.searchParams.get('request')).toBe('GetFeature');
      });

      it('sends the parameters written after the layer name', async () => {
        const fetchMock = stubFetch(() => featureCollection());
        const source = createSource({ geoservice: geoserviceWith({ layers: 'BDTOPO_V3:commune?apikey=KEY' }) });

        await source.loadFromCache(PARIS, RESOLUTION, WGS84);

        const url = requestedUrl(fetchMock);
        expect(url.searchParams.get('typeNames')).toBe('BDTOPO_V3:commune');
        expect(url.searchParams.get('apikey')).toBe('KEY');
      });

      it('asks for at most the maximum number of features', async () => {
        const fetchMock = stubFetch(() => featureCollection());
        const source = createSource({ maxFeatures: 500 });

        await source.loadFromCache(PARIS, RESOLUTION, WGS84);

        const url = requestedUrl(fetchMock);
        expect(url.searchParams.get('count')).toBe('500');
        expect(url.searchParams.get('maxFeatures')).toBe('500');
      });

      it('asks for the format of the service when it is not GeoJSON', async () => {
        const fetchMock = stubFetch(() => new Response(GML_COMMUNES));
        const source = createSource({ geoservice: geoserviceWith({ format: 'GML3' }) });

        await source.loadFromCache(PARIS, RESOLUTION, WGS84);

        expect(requestedUrl(fetchMock).searchParams.has('outputFormat')).toBe(false);
        expect(source.getFeatures()).toHaveLength(1);
        expect(source.getFeatures()[0].get('nom')).toBe('Paris');
        expect(source.getFeatures()[0].getGeometry()).toBeInstanceOf(Point);
      });

      it('asks again without the output format when the service refuses GeoJSON', async () => {
        const fetchMock = stubFetch((url) => (url.searchParams.has('outputFormat')
          ? exceptionReport('Unknown output format application/json')
          : new Response(GML_COMMUNES)));
        const source = createSource();

        await source.loadFromCache(PARIS, RESOLUTION, WGS84);

        expect(fetchMock).toHaveBeenCalledTimes(2);
        expect(requestedUrl(fetchMock, 1).searchParams.get('bbox')).toBe('2.3,48.8,2.4,48.9,EPSG:4326');
        expect(source.getFeatures()[0].get('nom')).toBe('Paris');
      });

      it('sends the filter as a CQL filter, without the extent', async () => {
        const fetchMock = stubFetch(() => featureCollection());
        const source = createSource({
          filter: { code_insee: '75056', population: 2100000, capitale: true, ancien_nom: null, oublie: undefined },
        });

        await source.loadFromCache(PARIS, RESOLUTION, WGS84);

        const url = requestedUrl(fetchMock);
        expect(url.searchParams.get('cql_filter'))
          .toBe("code_insee='75056' AND population=2100000 AND capitale=TRUE AND ancien_nom IS NULL");
        expect(url.searchParams.has('bbox')).toBe(false);
      });

      it('doubles the quotes of a text value in the filter', async () => {
        const fetchMock = stubFetch(() => featureCollection());
        const source = createSource({ filter: { nom: "L'Haÿ-les-Roses" } });

        await source.loadFromCache(PARIS, RESOLUTION, WGS84);

        expect(requestedUrl(fetchMock).searchParams.get('cql_filter')).toBe("nom='L''Haÿ-les-Roses'");
      });

      it('keeps the filter written in the service URL, without the extent', async () => {
        const fetchMock = stubFetch(() => featureCollection());
        const source = createSource({ geoservice: geoserviceWith({ url: `${SERVICE_URL}?CQL_FILTER=code_dep='75'` }) });

        await source.loadFromCache(PARIS, RESOLUTION, WGS84);

        const url = requestedUrl(fetchMock);
        expect(url.searchParams.get('CQL_FILTER')).toBe("code_dep='75'");
        expect(url.searchParams.has('bbox')).toBe(false);
      });

      it('finds the type name in the capabilities of the service when the service does not know it', async () => {
        const fetchMock = stubFetch((url) => {
          if (url.searchParams.get('request') === 'GetCapabilities') {
            return capabilities('BDTOPO_V3:commune', 'BDTOPO_V3:departement');
          }
          if (url.searchParams.get('typeNames') === 'commune') {
            return exceptionReport('Feature type :commune unknown');
          }
          return featureCollection(pointFeature('commune.1', [2.35, 48.85]));
        });
        vi.spyOn(console, 'warn').mockImplementation(() => {});
        const source = createSource({ geoservice: geoserviceWith({ layers: 'commune' }) });

        await source.loadFromCache(PARIS, RESOLUTION, WGS84);

        const capabilitiesUrl = requestedUrl(fetchMock, 2);
        expect(capabilitiesUrl.searchParams.get('request')).toBe('GetCapabilities');
        expect(capabilitiesUrl.searchParams.get('service')).toBe('WFS');
        expect(requestedUrl(fetchMock, 3).searchParams.get('typeNames')).toBe('BDTOPO_V3:commune');
        expect(featureIds(source)).toEqual(['commune.1']);
      });

      it.each([
        ['a type name of another namespace', 'OLD:commune', ['BDTOPO_V3:commune'], 'BDTOPO_V3:commune'],
        ['a namespace with a single type', 'ADMINEXPRESS-COG', ['ADMINEXPRESS-COG:region'], 'ADMINEXPRESS-COG:region'],
        ['a namespace with several types', 'ADMINEXPRESS-COG', ['ADMINEXPRESS-COG:region', 'ADMINEXPRESS-COG:epci'], 'ADMINEXPRESS-COG:epci'],
      ])('replaces %s by the one of the capabilities', async (_name, requested, available, expected) => {
        const fetchMock = stubFetch((url) => {
          if (url.searchParams.get('request') === 'GetCapabilities') {
            return capabilities(...available);
          }
          if (url.searchParams.get('typeNames') === requested) {
            return exceptionReport(`Feature type :${requested} unknown`);
          }
          return featureCollection();
        });
        vi.spyOn(console, 'warn').mockImplementation(() => {});
        const source = createSource({ geoservice: geoserviceWith({ layers: requested }) });

        await source.loadFromCache(PARIS, RESOLUTION, WGS84);

        expect(requestedUrl(fetchMock, 3).searchParams.get('typeNames')).toBe(expected);
      });

      it('gives up when the capabilities have no type of that name', async () => {
        const fetchMock = stubFetch((url) => (url.searchParams.get('request') === 'GetCapabilities'
          ? capabilities('BDTOPO_V3:departement')
          : exceptionReport('Feature type :commune unknown')));
        const source = createSource({ geoservice: geoserviceWith({ layers: 'commune' }) });
        const onLoadEnd = listen(source, 'loadend');

        await source.loadFromCache(PARIS, RESOLUTION, WGS84);

        expect(fetchMock).toHaveBeenCalledTimes(3);
        expect(onLoadEnd).toHaveBeenCalledWith(expect.objectContaining({
          status: 'error',
          error: new Error('WFS 400: Feature type :commune unknown'),
        }));
      });
    });

    describe('events and errors', () => {
      it('announces the start and the end of the loading', async () => {
        stubFetch(() => featureCollection(pointFeature('commune.1', [2.35, 48.85])));
        const source = createSource();
        const onLoadStart = listen(source, 'loadstart');
        const onLoadEnd = listen(source, 'loadend');

        await source.loadFromCache(PARIS, RESOLUTION, WGS84);

        expect(onLoadStart).toHaveBeenCalledWith(expect.objectContaining({ remains: 1 }));
        expect(onLoadEnd).toHaveBeenCalledWith(expect.objectContaining({ remains: 0 }));
        expect(onLoadEnd.mock.calls[0][0].error).toBeUndefined();
      });

      it('announces the error of the service', async () => {
        stubFetch(() => new Response('Oops', { status: 500, statusText: 'Internal Server Error' }));
        const source = createSource();
        const onLoadEnd = listen(source, 'loadend');

        await source.loadFromCache(PARIS, RESOLUTION, WGS84);

        expect(onLoadEnd).toHaveBeenCalledWith(expect.objectContaining({
          status: 'error',
          remains: 0,
          error: new Error('WFS 500: Internal Server Error'),
        }));
        expect(source.getFeatures()).toEqual([]);
      });

      it('announces the exception sent by the service with a success status', async () => {
        stubFetch(() => exceptionReport('Illegal property name: nom', 200));
        const source = createSource({ geoservice: geoserviceWith({ format: 'GML3' }) });
        const onLoadEnd = listen(source, 'loadend');

        await source.loadFromCache(PARIS, RESOLUTION, WGS84);

        expect(onLoadEnd).toHaveBeenCalledWith(expect.objectContaining({
          status: 'error',
          error: new Error('WFS Exception: Illegal property name: nom'),
        }));
      });

      it('stops waiting for the service after three minutes, without announcing an error', async () => {
        vi.useFakeTimers();
        stubFetch((_url, init) => new Promise<Response>((_resolve, reject) => {
          init?.signal?.addEventListener('abort', () => {
            const abortError = new Error('The operation was aborted');
            abortError.name = 'AbortError';
            reject(abortError);
          });
        }));
        const source = createSource({ geoservice: geoserviceWith({ format: 'GML3' }) });
        const onLoadEnd = listen(source, 'loadend');

        const loading = source.loadFromCache(PARIS, RESOLUTION, WGS84);
        await vi.advanceTimersByTimeAsync(3 * 60 * 1000);
        await loading;

        expect(onLoadEnd).toHaveBeenCalledWith(expect.objectContaining({ remains: 0 }));
        expect(onLoadEnd.mock.calls[0][0].error).toBeUndefined();
      });
    });

    describe('features read', () => {
      it('adds only the features that are not on the source yet', async () => {
        const source = createSource();
        stubFetch(() => featureCollection(pointFeature('commune.1', [2.35, 48.85]), pointFeature('commune.2', [2.36, 48.86])));
        await source.loadFromCache(PARIS, RESOLUTION, WGS84);

        stubFetch(() => featureCollection(pointFeature('commune.2', [2.36, 48.86]), pointFeature('commune.3', [4.85, 45.75])));
        await source.loadFromCache(LYON, RESOLUTION, WGS84);

        expect(featureIds(source)).toEqual(['commune.1', 'commune.2', 'commune.3']);
      });

      it('leaves out the features without a geometry', async () => {
        stubFetch(() => featureCollection(
          { type: 'Feature', id: 'commune.0', geometry: null, properties: {} },
          pointFeature('commune.1', [2.35, 48.85]),
        ));
        const source = createSource();

        await source.loadFromCache(PARIS, RESOLUTION, WGS84);

        expect(featureIds(source)).toEqual(['commune.1']);
      });

      it('asks the service only once for a layer loaded once', async () => {
        const fetchMock = stubFetch(() => featureCollection(pointFeature('commune.1', [2.35, 48.85])));
        const source = createSource({ once: true });

        await source.loadFromCache(PARIS, RESOLUTION, WGS84);
        await source.loadFromCache(LYON, RESOLUTION, WGS84);

        expect(fetchMock).toHaveBeenCalledTimes(1);
        expect(featureIds(source)).toEqual(['commune.1']);
      });

      // The layer stayed empty for good: the source counted the failed load as done.
      it('asks the service again for a layer loaded once whose first load failed', async () => {
        stubFetch(() => {
          throw new Error('Network down');
        });
        const source = createSource({ once: true });
        await source.loadFromCache(PARIS, RESOLUTION, WGS84);

        stubFetch(() => featureCollection(pointFeature('commune.1', [2.35, 48.85])));
        await source.loadFromCache(PARIS, RESOLUTION, WGS84);

        expect(featureIds(source)).toEqual(['commune.1']);
      });

      it('loads a layer loaded once again after a refresh', async () => {
        const fetchMock = stubFetch(() => featureCollection(pointFeature('commune.1', [2.35, 48.85])));
        const source = createSource({ once: true });
        await source.loadFromCache(PARIS, RESOLUTION, WGS84);

        source.refresh();
        await source.loadFromCache(PARIS, RESOLUTION, WGS84);

        expect(fetchMock).toHaveBeenCalledTimes(2);
        expect(featureIds(source)).toEqual(['commune.1']);
      });
    });

    describe('with a cache', () => {
      it('reads the features saved for the same extent instead of asking the service', async () => {
        const cache = createFeatureCache();
        stubFetch(() => featureCollection(pointFeature('commune.1', [2.35, 48.85])));
        await createSource({}, cache).loadFromCache(PARIS, RESOLUTION, WGS84);

        const fetchMock = stubFetch(() => featureCollection());
        const source = createSource({}, cache);
        await source.loadFromCache(PARIS, RESOLUTION, WGS84);

        expect(fetchMock).not.toHaveBeenCalled();
        expect(featureIds(source)).toEqual(['commune.1']);
      });

      it('reads the features saved for the same tile instead of asking the service', async () => {
        const cache = createFeatureCache();
        stubFetch(() => featureCollection(pointFeature('commune.1', [2.35, 48.85])));
        await createSource({ tileZoom: 12 }, cache).loadFromCache(PARIS, RESOLUTION, WGS84);

        const fetchMock = stubFetch(() => featureCollection());
        const source = createSource({ tileZoom: 12 }, cache);
        await source.loadFromCache(PARIS, RESOLUTION, WGS84);

        expect(fetchMock).not.toHaveBeenCalled();
        expect(featureIds(source)).toEqual(['commune.1']);
      });

      it('asks the service for an extent that is not in the cache', async () => {
        const cache = createFeatureCache();
        stubFetch(() => featureCollection(pointFeature('commune.1', [2.35, 48.85])));
        await createSource({}, cache).loadFromCache(PARIS, RESOLUTION, WGS84);

        const fetchMock = stubFetch(() => featureCollection(pointFeature('commune.3', [4.85, 45.75])));
        const source = createSource({}, cache);
        await source.loadFromCache(LYON, RESOLUTION, WGS84);

        expect(fetchMock).toHaveBeenCalledTimes(1);
        expect(featureIds(source)).toEqual(['commune.3']);
      });

      it('asks the service when the cache must not be used online', async () => {
        const cache = createFeatureCache();
        stubFetch(() => featureCollection(pointFeature('commune.1', [2.35, 48.85])));
        await createSource({}, cache).loadFromCache(PARIS, RESOLUTION, WGS84);

        const fetchMock = stubFetch(() => featureCollection(pointFeature('commune.1', [2.35, 48.85])));
        await createSource({ useCacheWhenOnline: false }, cache).loadFromCache(PARIS, RESOLUTION, WGS84);

        expect(fetchMock).toHaveBeenCalledTimes(1);
        expect(cache.loadFeatures).toHaveBeenCalledTimes(1);
      });

      it('saves nothing when the service sends no feature', async () => {
        const cache = createFeatureCache();
        stubFetch(() => featureCollection());

        await createSource({}, cache).loadFromCache(PARIS, RESOLUTION, WGS84);

        expect(cache.saveFeatures).not.toHaveBeenCalled();
      });

      it('loads the features of the service even when the cache fails', async () => {
        const cache = createFeatureCache();
        cache.loadFeatures.mockRejectedValue(new Error('Disk error'));
        cache.saveFeatures.mockRejectedValue(new Error('Disk full'));
        stubFetch(() => featureCollection(pointFeature('commune.1', [2.35, 48.85])));
        const source = createSource({}, cache);
        const onLoadEnd = listen(source, 'loadend');

        await source.loadFromCache(PARIS, RESOLUTION, WGS84);

        expect(featureIds(source)).toEqual(['commune.1']);
        expect(onLoadEnd.mock.calls[0][0].error).toBeUndefined();
      });

      it('reads the answer kept by a cache of answers instead of asking the service', async () => {
        const fetchMock = stubFetch(() => featureCollection());
        const cache = {
          loadCache: vi.fn(async () => JSON.stringify({
            type: 'FeatureCollection',
            features: [pointFeature('commune.1', [2.35, 48.85])],
          })),
          saveCache: vi.fn(),
        };
        const source = createSource({}, cache);

        await source.loadFromCache(PARIS, RESOLUTION, WGS84);

        expect(cache.loadCache).toHaveBeenCalledWith({ tileCoord: null, extent: PARIS, resolution: RESOLUTION });
        expect(fetchMock).not.toHaveBeenCalled();
        expect(featureIds(source)).toEqual(['commune.1']);
      });

      it('asks the cache of answers for its obsolete answer when it has no fresh one', async () => {
        const fetchMock = stubFetch(() => featureCollection());
        const cache = {
          loadCache: vi.fn(async (parameters: { obsolete?: boolean }) => {
            if (!parameters.obsolete) {
              throw 'obsolete';
            }
            return { type: 'FeatureCollection', features: [pointFeature('commune.1', [2.35, 48.85])] };
          }),
        };
        const source = createSource({}, cache);

        await source.loadFromCache(PARIS, RESOLUTION, WGS84);

        expect(cache.loadCache).toHaveBeenLastCalledWith(expect.objectContaining({ obsolete: true }));
        expect(fetchMock).not.toHaveBeenCalled();
        expect(featureIds(source)).toEqual(['commune.1']);
      });

      it('asks the service when the cache of answers has nothing, and gives it the answer to keep', async () => {
        const answer = JSON.stringify({ type: 'FeatureCollection', features: [pointFeature('commune.1', [2.35, 48.85])] });
        stubFetch(() => new Response(answer));
        const cache = {
          loadCache: vi.fn(async () => undefined),
          saveCache: vi.fn(),
        };
        const source = createSource({}, cache);

        await source.loadFromCache(PARIS, RESOLUTION, WGS84);

        expect(cache.saveCache).toHaveBeenCalledWith(answer, PARIS, RESOLUTION, null);
        expect(featureIds(source)).toEqual(['commune.1']);
      });
    });
  });

  describe('loadFeatures', () => {
    it('loads the features when OpenLayers asks for an extent', async () => {
      stubFetch(() => featureCollection(pointFeature('commune.1', [2.35, 48.85])));
      const source = createSource();
      const loaded = new Promise((resolve) => source.once('featuresloadend', resolve));

      source.loadFeatures(PARIS, RESOLUTION, WGS84);
      await loaded;

      expect(featureIds(source)).toEqual(['commune.1']);
    });

    it('tells OpenLayers when the loading fails', async () => {
      stubFetch(() => new Response('Oops', { status: 500 }));
      const source = createSource();
      const failed = new Promise((resolve) => source.once('featuresloaderror', resolve));

      source.loadFeatures(PARIS, RESOLUTION, WGS84);

      await expect(failed).resolves.toBeDefined();
    });
  });
});
