import { describe, expect, it, vi } from 'vitest';
import type { ApiClient } from 'collaboratif-client-api';
import Feature from 'ol/Feature';
import WKT from 'ol/format/WKT';
import { LineString, MultiLineString, MultiPoint, MultiPolygon, Point, Polygon } from 'ol/geom';
import type { Geometry } from 'ol/geom';
import { fromLonLat, get as getProjection } from 'ol/proj';

import { ReportManager } from '@/report/ReportManager';
import type { IReportStorage } from '@/abstracts/IReportStorage';
import type { ReportPostParams } from '@/report/types';

function createStorage(): IReportStorage {
  return {
    loadParams: vi.fn(async () => ({})),
    saveReport: vi.fn(async () => {}),
    getReport: vi.fn(async () => null),
    deleteReport: vi.fn(async () => {}),
    listReports: vi.fn(async () => []),
    getBlob: vi.fn(async (photo) => new Blob([photo.localPath ?? ''])),
    saveParam: vi.fn(async () => {}),
    getParam: vi.fn(async () => ({})),
    clearParam: vi.fn(async () => {}),
  };
}

function createApiClient() {
  return {
    addReport: vi.fn(async (_post: Record<string, any>) => ({ data: { id: 101, comment: 'Route fermée' } })),
    addAttachments: vi.fn(async (_reportId: number, _photos: Record<string, Blob>) => ({ data: {} })),
  };
}

function createManager() {
  const apiClient = createApiClient();
  const storage = createStorage();
  const manager = new ReportManager(apiClient as unknown as ApiClient, storage);
  return { manager, apiClient, storage };
}

function postParamsWith(values: Partial<ReportPostParams>): ReportPostParams {
  return {
    communityId: 0,
    themeId: 0,
    geometry: '',
    comment: 'Route fermée',
    ...values,
  };
}

function readSketch(sketch: string) {
  return JSON.parse(sketch);
}

const WGS84_LINE: [number, number][] = [[2.35, 48.85], [2.36, 48.86]];

describe('ReportManager', () => {
  describe('constructor', () => {
    it('starts from the default parameters', () => {
      const { manager } = createManager();

      expect(manager.params).toMatchObject({
        protocol: 'georem',
        version: '1.0',
        territory: 'fr',
        georems: {},
      });
    });

    it('takes the community, the theme and the default parameters from the options', () => {
      const manager = new ReportManager(createApiClient() as unknown as ApiClient, createStorage(), {
        communityId: 5,
        themeId: 8,
        defaultParams: { territory: 'gp' },
      });

      expect(manager.params.communityId).toBe(5);
      expect(manager.params.themeId).toBe(8);
      expect(manager.params.territory).toBe('gp');
    });
  });

  describe('feature2sketch', () => {
    it('returns an empty string without features', () => {
      const { manager } = createManager();

      expect(manager.feature2sketch(undefined as unknown as Feature[])).toBe('');
    });

    // The API refuses an object whose type does not match its geometry (IGNF/espaceco-mobile-refonte#116).
    it.each([
      ['Point', new Point([2.35, 48.85]), 'Point'],
      ['LineString', new LineString(WGS84_LINE), 'Ligne'],
      ['MultiLineString', new MultiLineString([WGS84_LINE]), 'MultiLigne'],
      ['Polygon', new Polygon([[[2.35, 48.85], [2.36, 48.85], [2.36, 48.86], [2.35, 48.85]]]), 'Polygone'],
      ['MultiPolygon', new MultiPolygon([[[[2.35, 48.85], [2.36, 48.85], [2.36, 48.86], [2.35, 48.85]]]]), 'MultiPolygone'],
    ])('gives a %s the type %s that the API pairs with it', (_name, geometry, type) => {
      const { manager } = createManager();

      const sketch = readSketch(manager.feature2sketch([new Feature(geometry as Geometry)]));

      expect(sketch.objects[0].type).toBe(type);
    });

    it('gives no type to a geometry the API has no type for', () => {
      const { manager } = createManager();

      const sketch = readSketch(manager.feature2sketch([new Feature(new MultiPoint([[2.35, 48.85]]))]));

      expect(sketch.objects[0].type).toBeUndefined();
    });

    it('writes each feature as a WKT geometry with the default style and its attributes', () => {
      const { manager } = createManager();
      const feature = new Feature({ geometry: new Point([2.35, 48.85]), nature: 'Route', importance: 3 });

      const sketch = readSketch(manager.feature2sketch([feature]));

      expect(sketch.objects).toEqual([{
        name: '',
        type: 'Point',
        geometry: 'POINT(2.35 48.85)',
        attributes: { nature: 'Route', importance: 3 },
        style: { graphicName: 'circle', diam: 2, frontcolor: '#FFAA00;1', backcolor: '#FFAA00;0.5' },
      }]);
    });

    it('centres the context on the first coordinate of the first feature', () => {
      const { manager } = createManager();

      const sketch = readSketch(manager.feature2sketch([
        new Feature(new LineString(WGS84_LINE)),
        new Feature(new Point([5, 45])),
      ]));

      expect(sketch.context).toEqual({
        lon: '2.3500000',
        lat: '48.8500000',
        zoom: 15,
        layers: ['GEOGRAPHICALGRIDSYSTEMS.MAPS'],
      });
      expect(sketch.objects).toHaveLength(2);
    });

    it('writes the geometries in WGS84 when the features are in another projection', () => {
      const { manager } = createManager();
      const feature = new Feature(new LineString(WGS84_LINE.map((coordinate) => fromLonLat(coordinate))));

      const sketch = readSketch(manager.feature2sketch([feature], getProjection('EPSG:3857')!));

      const geometry = new WKT().readGeometry(sketch.objects[0].geometry) as LineString;
      const [first, second] = geometry.getCoordinates();
      expect(first[0]).toBeCloseTo(2.35, 7);
      expect(first[1]).toBeCloseTo(48.85, 7);
      expect(second[0]).toBeCloseTo(2.36, 7);
      expect(second[1]).toBeCloseTo(48.86, 7);
      expect(sketch.context.lon).toBe('2.3500000');
      expect(sketch.context.lat).toBe('48.8500000');
    });

    it('leaves the features of the map in their own projection', () => {
      const { manager } = createManager();
      const coordinates = fromLonLat([2.35, 48.85]);
      const feature = new Feature(new Point(coordinates));

      manager.feature2sketch([feature], getProjection('EPSG:3857')!);

      expect((feature.getGeometry() as Point).getCoordinates()).toEqual(coordinates);
      expect(feature.getGeometry()).toBeDefined();
    });

    it('keeps the Z and M values of an XYZM geometry in a GeoJSON attribute', () => {
      const { manager } = createManager();
      const geometry = new LineString([[2.35, 48.85, 35, 1], [2.36, 48.86, 36, 2]], 'XYZM');

      const sketch = readSketch(manager.feature2sketch([new Feature(geometry)]));

      expect(JSON.parse(sketch.objects[0].attributes.geom)).toEqual({
        type: 'LineString',
        coordinates: [[2.35, 48.85, 35, 1], [2.36, 48.86, 36, 2]],
      });
    });
  });

  describe('sketch2feature', () => {
    it('reads each object as a feature in Web Mercator, with its attributes', () => {
      const { manager } = createManager();
      const sketch = JSON.stringify({
        objects: [{ geometry: 'POINT(2.35 48.85)', attributes: { nature: 'Route' } }],
      });

      const [feature] = manager.sketch2feature(sketch);

      const [x, y] = (feature.getGeometry() as Point).getCoordinates();
      const [expectedX, expectedY] = fromLonLat([2.35, 48.85]);
      expect(x).toBeCloseTo(expectedX, 4);
      expect(y).toBeCloseTo(expectedY, 4);
      expect(feature.get('nature')).toBe('Route');
    });

    it('reads the objects in the projection asked for', () => {
      const { manager } = createManager();

      const [feature] = manager.sketch2feature(
        { objects: [{ geometry: 'POINT(2.35 48.85)' }] },
        getProjection('EPSG:4326')!,
      );

      expect((feature.getGeometry() as Point).getCoordinates()).toEqual([2.35, 48.85]);
    });

    it('gives back the features written by feature2sketch', () => {
      const { manager } = createManager();
      const projection = getProjection('EPSG:3857')!;
      const coordinates = WGS84_LINE.map((coordinate) => fromLonLat(coordinate));

      const sketch = manager.feature2sketch([new Feature(new LineString(coordinates))], projection);
      const [feature] = manager.sketch2feature(sketch, projection);

      const readCoordinates = (feature.getGeometry() as LineString).getCoordinates();
      expect(readCoordinates[0][0]).toBeCloseTo(coordinates[0][0], 4);
      expect(readCoordinates[1][1]).toBeCloseTo(coordinates[1][1], 4);
    });

    it.each([
      ['a text that is not JSON', '{not json'],
      ['a sketch without objects', JSON.stringify({ context: {} })],
      ['nothing', null],
    ])('returns no feature for %s', (_name, sketch) => {
      const { manager } = createManager();

      expect(manager.sketch2feature(sketch)).toEqual([]);
    });

    it('skips the objects without a readable geometry and keeps the others', () => {
      const { manager } = createManager();
      const sketch = {
        objects: [
          null,
          { attributes: { nature: 'Sans géométrie' } },
          { geometry: '' },
          { geometry: 'NOT A GEOMETRY' },
          { geometry: 'POINT(2.35 48.85)', attributes: { nature: 'Route' } },
        ],
      };

      const features = manager.sketch2feature(sketch);

      expect(features).toHaveLength(1);
      expect(features[0].get('nature')).toBe('Route');
    });
  });

  describe('createReport', () => {
    it('refuses a report when no geometry is set', async () => {
      const { manager, apiClient } = createManager();

      await expect(manager.createReport(postParamsWith({}))).rejects.toThrow('BADREM');
      expect(apiClient.addReport).not.toHaveBeenCalled();
    });

    it('sends the comment and the geometry of the manager, without community', async () => {
      const { manager, apiClient } = createManager();
      manager.params.geometry = 'POINT(2.35 48.85)';
      manager.params.lon = 2.35;
      manager.params.lat = 48.85;

      const report = await manager.createReport(postParamsWith({ comment: 'Route fermée' }));

      expect(apiClient.addReport).toHaveBeenCalledWith({
        comment: 'Route fermée',
        geometry: 'POINT(2.35 48.85)',
        community: '-1',
      });
      expect(report).toEqual({ id: 101, comment: 'Route fermée' });
    });

    it('sends the community, and the theme with its attributes', async () => {
      const { manager, apiClient } = createManager();
      manager.params.geometry = 'POINT(2.35 48.85)';
      manager.params.lon = 2.35;

      await manager.createReport(postParamsWith({
        communityId: 5,
        themes: '12::Route',
        theme: 'Route',
        attributes: JSON.stringify({ nature: 'Chemin' }),
      }));

      const post = apiClient.addReport.mock.calls[0][0];
      expect(post.community).toBe(5);
      expect(JSON.parse(post.attributes)).toEqual({
        community: 12,
        theme: 'Route',
        attributes: { nature: 'Chemin' },
      });
    });

    it('sends the sketch given, or else the sketch of the features', async () => {
      const { manager, apiClient } = createManager();
      manager.params.geometry = 'POINT(2.35 48.85)';
      manager.params.lon = 2.35;
      const features = [new Feature(new Point([2.35, 48.85]))];

      await manager.createReport(postParamsWith({ sketch: '{"objects":[]}', features }));
      await manager.createReport(postParamsWith({ features }));

      const posts = apiClient.addReport.mock.calls.map((call) => call[0]);
      expect(posts[0].sketch).toBe('{"objects":[]}');
      expect(posts[1].sketch).toBe(manager.feature2sketch(features));
    });

    it('announces the created report, and the submitted report when asked', async () => {
      const { manager } = createManager();
      manager.params.geometry = 'POINT(2.35 48.85)';
      manager.params.lon = 2.35;
      const onCreated = vi.fn();
      const onSubmitted = vi.fn();
      manager.on('report:created', onCreated);
      manager.on('report:submitted', onSubmitted);

      await manager.createReport(postParamsWith({}));
      expect(onCreated).toHaveBeenCalledWith({ report: { id: 101, comment: 'Route fermée' } });
      expect(onSubmitted).not.toHaveBeenCalled();

      await manager.createReport(postParamsWith({}), true);
      expect(onSubmitted).toHaveBeenCalledWith({ report: { id: 101, comment: 'Route fermée' }, serverId: 101 });
    });

    it('announces the error of the API and throws it again', async () => {
      const { manager, apiClient } = createManager();
      manager.params.geometry = 'POINT(2.35 48.85)';
      manager.params.lon = 2.35;
      const error = new Error('Network down');
      apiClient.addReport.mockRejectedValueOnce(error);
      const onError = vi.fn();
      manager.on('report:error', onError);

      await expect(manager.createReport(postParamsWith({}))).rejects.toBe(error);
      expect(onError).toHaveBeenCalledWith({ error, message: 'Network down' });
    });

    it('sends the photos of the report once it is created', async () => {
      const { manager, apiClient } = createManager();
      manager.params.geometry = 'POINT(2.35 48.85)';
      manager.params.lon = 2.35;

      await manager.createReport(postParamsWith({ photos: [{ localPath: 'photo.jpg' }] }));

      expect(apiClient.addAttachments).toHaveBeenCalledWith(101, { photo0: expect.any(Blob) });
    });
  });

  describe('uploadAttachements', () => {
    const photos = [{ localPath: 'first.jpg' }, { localPath: 'second.jpg' }];

    it('does nothing when there is no photo to send', async () => {
      const { manager, apiClient } = createManager();

      await manager.uploadAttachements(101, postParamsWith({ photos: [], photosToSend: true }));
      await manager.uploadAttachements(101, postParamsWith({ photos, photosToSend: false }));

      expect(apiClient.addAttachments).not.toHaveBeenCalled();
    });

    it('sends the photos read from the storage, then saves the parameters', async () => {
      const { manager, apiClient, storage } = createManager();
      const onUploading = vi.fn();
      const onUploaded = vi.fn();
      manager.on('attachment:uploading', onUploading);
      manager.on('attachment:uploaded', onUploaded);

      await manager.uploadAttachements(101, postParamsWith({ photos, photosToSend: true }));

      expect(storage.getBlob).toHaveBeenCalledWith(photos[0]);
      expect(storage.getBlob).toHaveBeenCalledWith(photos[1]);
      expect(apiClient.addAttachments).toHaveBeenCalledWith(101, {
        photo0: expect.any(Blob),
        photo1: expect.any(Blob),
      });
      expect(storage.saveParam).toHaveBeenCalledWith(manager.params);
      expect(onUploading).toHaveBeenCalledWith({ reportId: 101, progress: 0 });
      expect(onUploaded).toHaveBeenCalledWith({ reportId: 101, attachmentId: expect.any(Number) });
      expect(Object.values(manager.params.georems!)).toEqual([{ photosToSend: false }]);
    });

    it('keeps the photos to send again when the upload fails', async () => {
      const { manager, apiClient, storage } = createManager();
      apiClient.addAttachments.mockRejectedValueOnce(new Error('Network down'));
      const onError = vi.fn();
      manager.on('report:error', onError);

      await expect(manager.uploadAttachements(101, postParamsWith({ photos, photosToSend: true })))
        .rejects.toThrow('Network down');

      expect(Object.values(manager.params.georems!)).toEqual([{ photosToSend: true, error: 'Network down' }]);
      expect(storage.saveParam).toHaveBeenCalledWith(manager.params);
      expect(onError).toHaveBeenCalledWith({ error: expect.any(Error), message: 'Network down' });
    });

    it('throws a readable error when the upload fails without an Error', async () => {
      const { manager, apiClient } = createManager();
      apiClient.addAttachments.mockRejectedValueOnce('timeout');

      await expect(manager.uploadAttachements(101, postParamsWith({ photos, photosToSend: true })))
        .rejects.toThrow("Echec d'envoi des images");
    });
  });
});
