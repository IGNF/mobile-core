/**
 * Report source for displaying georep reports on the map
 * Migrated from: ol/source/Report.js
 */

import { ApiClient } from 'collaboratif-client-api';

import EventManager from '../utils/EventManager';

import { Community, User } from '../collaborative/types';
import { ReportSourceOptions } from './types';

import { Feature } from 'ol';
import { BASE_RADIUS, Report, ReportStatus, STATUS_STYLES, ClosedReportStatus } from '../report/types';
import { Style } from 'ol/style';
import CircleStyle from 'ol/style/Circle';
import { Extent } from 'ol/extent';
import WKT from 'ol/format/WKT';
import Projection from 'ol/proj/Projection';

const REPORT_TRANSPORT_GEOMETRY_NAME = '__report_transport_geometry__';

export default class ReportSource {

  private _cluster: Style[] = [];
  private _apiClient: ApiClient;
  private _eventManager: EventManager;
  private _cache?: any; // ICacheStorage - avoiding circular dependency
  private _communityId?: number;
  private _loadClosed: boolean;

  constructor(options: ReportSourceOptions) {
    this._apiClient = options.client;
    this._eventManager = new EventManager();
    this._cluster = [];
    this._cache = options.cache;
    this._communityId = options.communityId;
    this._loadClosed = options.loadClosed ?? false;
  }

  /**
   *
   * @param feature - The feature to get the status style for
   * @returns The status style for the feature
   */
  public getStatusStyle(feature: Feature): Style {
    if (feature.get('status')) {
      return STATUS_STYLES[feature.get('status') as ReportStatus] || new Style({});
    }
    else if (feature.get('features')) {
      const featuresLength = feature.get('features').length;
      if (featuresLength < 2) {
        return this.getStatusStyle(feature.get('features')[0]);
      }
      else {
        if (!this._cluster[featuresLength] && STATUS_STYLES[ReportStatus.Cluster]) {
          this._cluster[featuresLength] = STATUS_STYLES[ReportStatus.Cluster].clone();
          (STATUS_STYLES[ReportStatus.Cluster].getImage() as CircleStyle)?.setRadius(Math.min(10, featuresLength / 2) + BASE_RADIUS);
          this._cluster[featuresLength] = STATUS_STYLES[ReportStatus.Cluster].clone();
        }
        return this._cluster[featuresLength];
      }
    }
    else {
      return STATUS_STYLES[ReportStatus.Pending] || new Style({});
    }
  }

  /**
   * Gets the cache key for reports based on community ID
   * @returns Cache key string
   */
  private getCacheKey(): string {
    const communityId = this._communityId || 'default';
    return `reports:${communityId}`;
  }

  /**
   * Builds a transport feature that keeps report.geometry as WKT text.
   * OpenLayers expects the feature geometry property to be an actual Geometry instance.
   */
  private createTransportFeature(report: Report): Feature {
    const feature = new Feature();
    feature.setGeometryName(REPORT_TRANSPORT_GEOMETRY_NAME);
    feature.setProperties(report);
    return feature;
  }

  private normalizeReportEntry(entry: Feature | Report): Report {
    if (entry instanceof Feature) {
      const properties = entry.getProperties() as Report;
      if (typeof properties.geometry !== 'string') {
        throw new TypeError('Report feature must expose a WKT string in the "geometry" property');
      }
      return properties;
    }

    if (typeof entry.geometry !== 'string') {
      throw new TypeError('Report must expose a WKT string in the "geometry" property');
    }
    return entry;
  }

  /**
   * Saves reports to cache
   * @param reports - Reports to cache
   */
  private async saveToCache(reports: Report[]): Promise<void> {
    if (!this._cache) return;

    try {
      const features = reports.map(report => this.createTransportFeature(report));

      const cacheKey = this.getCacheKey();
      await this._cache.saveFeatures(cacheKey, features);
    } catch (error) {
      console.error('Failed to save reports to cache:', error);
    }
  }

  /**
   * Loads reports from cache
   * @returns Cached reports or empty array
   */
  private async loadFromCache(): Promise<Report[]> {
    if (!this._cache) return [];

    try {
      const cacheKey = this.getCacheKey();
      const features: Feature[] = await this._cache.loadFeatures(cacheKey);
      
      // Convert features back to reports
      return features.map((feature: Feature) => {
        const properties = { ...feature.getProperties() } as Record<string, unknown>;
        delete properties[REPORT_TRANSPORT_GEOMETRY_NAME];
        return properties as unknown as Report;
      });
    } catch (error) {
      console.error('Failed to load reports from cache:', error);
      return [];
    }
  }

  /**
   * Load features from a WKT string
   *
   * @param entries - The features or reports to load
   * @param projection - The projection to use
   * @returns The loaded features
   */
  async loadFeatures(features: Feature[], projection: Projection): Promise<Feature[]>;
  async loadFeatures(reports: Report[], projection: Projection): Promise<Feature[]>;
  async loadFeatures(entries: Array<Feature | Report>, projection: Projection): Promise<Feature[]> {
    if(entries.length === 0) {
      return [];
    }

    const loadedFeatures: Feature[] = [];
    const format = new WKT();

    // Convert WKT geometry strings to OpenLayers geometries and reproject to map projection
    entries.forEach(entry => {
      const report = this.normalizeReportEntry(entry);
      const f = format.readFeature(report.geometry, {
        dataProjection: 'EPSG:4326',
        featureProjection: projection
      });
      if (!f) {
        return;
      }
      f.setProperties({ report: this.createTransportFeature(report) });
      loadedFeatures.push(f);
    });

    // where is this implemented?
    // this.addFeatures(loadedFeatures);

    if (loadedFeatures.length === 100) {
      this._eventManager.emit('overload');
    }

    return loadedFeatures;
  }

  /**
   * Load reports from the server
   *
   * @param extent - The extent to load reports for
   * @param page - The page number to load
   * @param loadClosedReports - Whether to load closed reports (defaults to instance setting)
   * @returns The reports
   */
  async loadReports(extent: Extent, page: number = 1, loadClosedReports?: boolean): Promise<Report[]> {
    try {
      const userResponse = await this._apiClient.getUser();
      const user = userResponse?.data as Partial<User> | undefined;
      const communities = Array.isArray(user?.communities) ? user.communities : [];
      const activeCommunity = communities.find((community: Community) => community.active === true)?.id;

      // Use instance setting if not explicitly provided
      const shouldLoadClosed = loadClosedReports ?? this._loadClosed;

      // Update community ID if not set
      if (!this._communityId && activeCommunity) {
        this._communityId = activeCommunity;
      }

      const targetCommunityId = this._communityId ?? activeCommunity;
      const params: {
        box: string;
        limit: number;
        communities?: number[];
        page: number;
      } = {
        box: extent.join(','),
        limit: 100,
        page: page
      };
      if (typeof targetCommunityId === 'number') {
        params.communities = [targetCommunityId];
      }

      // Known bug, see tests/BUGS.md: this list is never sent to the API, so closed reports are always loaded.
      let reportStatus = Object.values(ReportStatus);
      if (!shouldLoadClosed) {
        const closedStatus = Object.values(ClosedReportStatus);
        // eslint-disable-next-line @typescript-eslint/no-unused-vars
        reportStatus = reportStatus.filter(status => !closedStatus.includes(status as unknown as ClosedReportStatus));
      }

      const reportsResponse = await this._apiClient.getReports(params);

      const contentRangeParts = reportsResponse.headers["content-range"].split('/');
      const range = contentRangeParts[0].split('-');
      
      if (reportsResponse.status == 200 || (reportsResponse.status == 206 && range[1] === contentRangeParts[1])) {
        // Successfully loaded all reports - save to cache
        const reports = reportsResponse.data;
        await this.saveToCache(reports);
        return reports;
      } else if (reportsResponse.status == 206) {
        // Partial content - load next page recursively
        page = page + 1;
        const nextResult = await this.loadReports(extent, page, shouldLoadClosed);
        const allReports = nextResult.concat(reportsResponse.data);
        
        // Save complete result to cache
        await this.saveToCache(allReports);
        return allReports;
      } else {
        // Request failed - load from cache
        console.warn('Failed to load reports from server, loading from cache');
        return await this.loadFromCache();
      }
    } catch (error) {
      // On error, try to load from cache
      console.error('Error loading reports:', error);
      return await this.loadFromCache();
    }
  }

  async getReport(_reportId: number): Promise<Report | null> {
    throw new Error('Not implemented');
  }

}
