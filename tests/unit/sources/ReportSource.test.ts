import { describe, expect, it, vi } from 'vitest';
import type { ApiClient } from 'collaboratif-client-api';
import Feature from 'ol/Feature';
import { Point } from 'ol/geom';
import { fromLonLat, get as getProjection } from 'ol/proj';
import CircleStyle from 'ol/style/Circle';
import Style from 'ol/style/Style';

import ReportSource from '@/sources/ReportSource';
import type { ReportSourceOptions } from '@/sources/types';
import { ReportStatus, STATUS_STYLES } from '@/report/types';
import type { Report } from '@/report/types';

const EXTENT = [2.3, 48.8, 2.4, 48.9];
const WEB_MERCATOR = getProjection('EPSG:3857')!;

function reportWith(values: Partial<Report>): Report {
  return {
    id: 1,
    communityId: 5,
    themeId: 8,
    geometry: 'POINT(2.35 48.85)',
    comment: 'Route fermée',
    status: ReportStatus.Pending,
    createdAt: new Date('2026-12-01T10:00:00Z'),
    ...values,
  };
}

/** An answer of GET /reports: 206 Partial Content while other pages remain. */
function reportsResponse(reports: Report[], contentRange: string, status = 200) {
  return { status, data: reports, headers: { 'content-range': contentRange } };
}

function createApiClient() {
  return {
    getUser: vi.fn(async (): Promise<{ data?: unknown }> => ({ data: { communities: [{ id: 5, active: true }] } })),
    getReports: vi.fn(async (_params: Record<string, any>) => reportsResponse([reportWith({})], '1-1/1')),
  };
}

/** A cache of features kept in memory, like the one the application gives for the offline mode. */
function createCache() {
  const saved = new Map<string, Feature[]>();
  return {
    saveFeatures: vi.fn(async (key: string, features: Feature[]) => {
      saved.set(key, features);
    }),
    loadFeatures: vi.fn(async (key: string) => saved.get(key) ?? []),
  };
}

function createSource(options: Partial<ReportSourceOptions> = {}) {
  const apiClient = createApiClient();
  const cache = createCache();
  const source = new ReportSource({ client: apiClient as unknown as ApiClient, cache, ...options });
  return { source, apiClient, cache };
}

function silenceConsole() {
  vi.spyOn(console, 'error').mockImplementation(() => {});
  vi.spyOn(console, 'warn').mockImplementation(() => {});
}

function clusterOf(size: number): Feature {
  return new Feature({ features: Array.from({ length: size }, () => new Feature()) });
}

function radiusOf(style: Style): number {
  return (style.getImage() as CircleStyle).getRadius();
}

describe('ReportSource', () => {
  describe('getStatusStyle', () => {
    it.each(Object.values(ReportStatus))('has a style for the status %s', (status) => {
      const { source } = createSource();

      const style = source.getStatusStyle(new Feature({ status }));

      expect(style).toBeDefined();
      expect(style).toBe(STATUS_STYLES[status]);
    });

    it('gives an empty style to an unknown status', () => {
      const { source } = createSource();

      const style = source.getStatusStyle(new Feature({ status: 'archived' }));

      expect(style).toBeInstanceOf(Style);
      expect(style.getImage()).toBeNull();
    });

    it('gives the pending style to a feature without status', () => {
      const { source } = createSource();

      expect(source.getStatusStyle(new Feature())).toBe(STATUS_STYLES[ReportStatus.Pending]);
    });

    it('gives a cluster of one report the style of that report', () => {
      const { source } = createSource();
      const cluster = new Feature({ features: [new Feature({ status: ReportStatus.Valid })] });

      expect(source.getStatusStyle(cluster)).toBe(STATUS_STYLES[ReportStatus.Valid]);
    });

    it('draws a cluster bigger as it holds more reports, up to a limit', () => {
      const { source } = createSource();

      expect(radiusOf(source.getStatusStyle(clusterOf(2)))).toBe(9);
      expect(radiusOf(source.getStatusStyle(clusterOf(10)))).toBe(13);
      expect(radiusOf(source.getStatusStyle(clusterOf(20)))).toBe(18);
      expect(radiusOf(source.getStatusStyle(clusterOf(60)))).toBe(18);
    });

    it('keeps one style per cluster size', () => {
      const { source } = createSource();

      const first = source.getStatusStyle(clusterOf(3));
      source.getStatusStyle(clusterOf(4));

      expect(source.getStatusStyle(clusterOf(3))).toBe(first);
      expect(radiusOf(first)).toBe(9.5);
    });
  });

  describe('loadFeatures', () => {
    it('returns no feature for no report', async () => {
      const { source } = createSource();

      expect(await source.loadFeatures([] as Report[], WEB_MERCATOR)).toEqual([]);
    });

    it('reads the WKT geometry of each report in the projection of the map', async () => {
      const { source } = createSource();

      const features = await source.loadFeatures([
        reportWith({ id: 1, geometry: 'POINT(2.35 48.85)' }),
        reportWith({ id: 2, geometry: 'LINESTRING(2.35 48.85,2.36 48.86)' }),
      ], WEB_MERCATOR);

      expect(features).toHaveLength(2);
      const [x, y] = (features[0].getGeometry() as Point).getCoordinates();
      const [expectedX, expectedY] = fromLonLat([2.35, 48.85]);
      expect(x).toBeCloseTo(expectedX, 4);
      expect(y).toBeCloseTo(expectedY, 4);
      expect(features[1].getGeometry()!.getType()).toBe('LineString');
    });

    it('keeps the report, with its WKT geometry, on the feature', async () => {
      const { source } = createSource();

      const [feature] = await source.loadFeatures([
        reportWith({ id: 12, status: ReportStatus.Reject, comment: 'Chemin effacé' }),
      ], WEB_MERCATOR);

      const report = feature.get('report') as Feature;
      expect(report.get('id')).toBe(12);
      expect(report.get('status')).toBe(ReportStatus.Reject);
      expect(report.get('comment')).toBe('Chemin effacé');
      expect(report.get('geometry')).toBe('POINT(2.35 48.85)');
    });

    it('reads again the report kept on a feature', async () => {
      const { source } = createSource();
      const [feature] = await source.loadFeatures([reportWith({ id: 12 })], WEB_MERCATOR);

      const [again] = await source.loadFeatures([feature.get('report') as Feature], getProjection('EPSG:4326')!);

      expect((again.getGeometry() as Point).getCoordinates()).toEqual([2.35, 48.85]);
      expect((again.get('report') as Feature).get('id')).toBe(12);
    });

    it('refuses a report without a WKT geometry', async () => {
      const { source } = createSource();

      await expect(source.loadFeatures([reportWith({ geometry: undefined })], WEB_MERCATOR))
        .rejects.toThrow('Report must expose a WKT string in the "geometry" property');
      await expect(source.loadFeatures([new Feature({ id: 12 })], WEB_MERCATOR))
        .rejects.toThrow('Report feature must expose a WKT string in the "geometry" property');
    });
  });

  describe('loadReports', () => {
    it('asks the reports of the extent for the active community of the user', async () => {
      const { source, apiClient } = createSource();

      await source.loadReports(EXTENT);

      expect(apiClient.getReports).toHaveBeenCalledWith({
        box: '2.3,48.8,2.4,48.9',
        limit: 100,
        page: 1,
        communities: [5],
      });
    });

    it('asks the reports of the community given rather than the active one', async () => {
      const { source, apiClient } = createSource({ communityId: 9 });

      await source.loadReports(EXTENT);

      expect(apiClient.getReports.mock.calls[0][0].communities).toEqual([9]);
    });

    it.each([
      ['has no active community', { data: { communities: [{ id: 5, active: false }] } }],
      ['cannot be read', { data: undefined }],
    ])('asks the reports of every community when the user %s', async (_name, user) => {
      const { source, apiClient } = createSource();
      apiClient.getUser.mockResolvedValueOnce(user);

      await source.loadReports(EXTENT);

      expect(apiClient.getReports.mock.calls[0][0]).not.toHaveProperty('communities');
    });

    it('returns the reports, and saves them in the cache of the community', async () => {
      const { source, apiClient, cache } = createSource();
      const reports = [reportWith({ id: 1 }), reportWith({ id: 2 })];
      apiClient.getReports.mockResolvedValueOnce(reportsResponse(reports, '1-2/2'));

      expect(await source.loadReports(EXTENT)).toEqual(reports);
      expect(cache.saveFeatures).toHaveBeenCalledWith('reports:5', [expect.any(Feature), expect.any(Feature)]);
    });

    it('saves the reports without community in a default cache', async () => {
      const { source, apiClient, cache } = createSource();
      apiClient.getUser.mockResolvedValueOnce({ data: { communities: [] } });

      await source.loadReports(EXTENT);

      expect(cache.saveFeatures).toHaveBeenCalledWith('reports:default', [expect.any(Feature)]);
    });

    it('returns a last page of partial content without asking for more', async () => {
      const { source, apiClient } = createSource();
      apiClient.getReports.mockResolvedValueOnce(reportsResponse([reportWith({ id: 101 })], '101-101/101', 206));

      const reports = await source.loadReports(EXTENT, 2);

      expect(reports.map((report) => report.id)).toEqual([101]);
      expect(apiClient.getReports).toHaveBeenCalledTimes(1);
    });

    it('loads the next pages while the API sends partial content', async () => {
      const { source, apiClient, cache } = createSource();
      apiClient.getReports
        .mockResolvedValueOnce(reportsResponse([reportWith({ id: 1 })], '1-100/250', 206))
        .mockResolvedValueOnce(reportsResponse([reportWith({ id: 2 })], '101-200/250', 206))
        .mockResolvedValueOnce(reportsResponse([reportWith({ id: 3 })], '201-250/250', 206));

      const reports = await source.loadReports(EXTENT);

      expect(apiClient.getReports.mock.calls.map((call) => call[0].page)).toEqual([1, 2, 3]);
      expect(reports.map((report) => report.id).sort()).toEqual([1, 2, 3]);
      expect(cache.saveFeatures).toHaveBeenLastCalledWith('reports:5', expect.any(Array));
      expect(cache.saveFeatures.mock.lastCall![1]).toHaveLength(3);
    });

    it('gives back the reports of the cache when the API fails', async () => {
      silenceConsole();
      const { source, apiClient } = createSource();
      const reports = [reportWith({ id: 1 }), reportWith({ id: 2, status: ReportStatus.Valid })];
      apiClient.getReports.mockResolvedValueOnce(reportsResponse(reports, '1-2/2'));
      await source.loadReports(EXTENT);

      apiClient.getReports.mockRejectedValueOnce(new Error('Network Error'));

      expect(await source.loadReports(EXTENT)).toEqual(reports);
    });

    it('gives back the reports of the cache when the API answers neither 200 nor 206', async () => {
      silenceConsole();
      const { source, apiClient } = createSource();
      await source.loadReports(EXTENT);

      apiClient.getReports.mockResolvedValueOnce(reportsResponse([], '*/0', 204));

      expect(await source.loadReports(EXTENT)).toEqual([reportWith({})]);
    });

    it('returns no report when the API fails and nothing is cached', async () => {
      silenceConsole();
      const { source, apiClient } = createSource();
      apiClient.getReports.mockRejectedValueOnce(new Error('Network Error'));

      expect(await source.loadReports(EXTENT)).toEqual([]);
    });

    it('returns no report when the API fails without a cache', async () => {
      silenceConsole();
      const { source, apiClient } = createSource({ cache: undefined });
      apiClient.getReports.mockRejectedValueOnce(new Error('Network Error'));

      expect(await source.loadReports(EXTENT)).toEqual([]);
    });

    it('returns no report when the API and the cache both fail', async () => {
      silenceConsole();
      const { source, apiClient, cache } = createSource();
      apiClient.getReports.mockRejectedValueOnce(new Error('Network Error'));
      cache.loadFeatures.mockRejectedValueOnce(new Error('Disk error'));

      expect(await source.loadReports(EXTENT)).toEqual([]);
    });

    it('returns the reports even when the cache cannot save them', async () => {
      silenceConsole();
      const { source, cache } = createSource();
      cache.saveFeatures.mockRejectedValueOnce(new Error('Disk full'));

      expect(await source.loadReports(EXTENT)).toEqual([reportWith({})]);
    });
  });
});
