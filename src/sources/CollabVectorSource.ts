/**
 * CollabVectorSource - OpenLayers source for collaborative vector layers
 * @migrated from ol/source/CollabVector.js of the CordovApp module
 */

import { ProjectionUtils } from '../utils/ProjectionUtils';

import { COLLAB_VECTOR_DEFAULT_VALUES, DEFAULT_VECTOR_PROJECTION_CODE } from './DefaultSourceValues';

import VectorSource from 'ol/source/Vector';
import { tile, bbox } from 'ol/loadingstrategy';
import { createXYZ, TileGrid } from 'ol/tilegrid';
import { Collection, Feature } from 'ol';
import WKT from 'ol/format/WKT';
import GeoJSON from 'ol/format/GeoJSON';

import proj4 from 'proj4';
import { getCenter } from 'ol/extent';
import { transformExtent } from 'ol/proj';
import { Geometry } from 'ol/geom';

import { CollabVectorSourceOptions } from './types';
import { Table } from '../collaborative/types';
import { DocumentManager, isCollaborativeDocumentDraft } from '../collaborative/DocumentManager';
import { SOURCE_ERROR_CODES } from './ErrorCodes';

import PathUtils from '../utils/PathUtils';
const pathUtils = new PathUtils();

const FEATURE_TRANSACTION_STATES = {
  insert: 'Insert',
  update: 'Update',
  delete: 'Delete',
} as const;

type FeatureTransactionState =
  typeof FEATURE_TRANSACTION_STATES[keyof typeof FEATURE_TRANSACTION_STATES];

/** One transaction action, with the local feature it was built from. */
interface PendingTransactionAction {
  feature: Feature;
  action: Record<string, unknown>;
}

/** The collaborative API refuses transactions with more than 40 actions. */
const MAX_ACTIONS_PER_TRANSACTION = 40;

/** First wait before loading a failed tile again. The next waits double, up to three retries. */
const FAILED_EXTENT_RETRY_MS = 2000;
const MAX_FAILED_EXTENT_RETRIES = 3;

function isFeatureState(
  featureState: unknown,
  expectedState: FeatureTransactionState
): boolean {
  if (featureState === expectedState) {
    return true;
  }

  switch (expectedState) {
    case FEATURE_TRANSACTION_STATES.insert:
      return featureState === 'INSERT';
    case FEATURE_TRANSACTION_STATES.update:
      return featureState === 'UPDATE';
    case FEATURE_TRANSACTION_STATES.delete:
      return featureState === 'DELETE';
    default:
      return false;
  }
}

function uniqueStrings(values: Array<string | undefined>): string[] {
  const result: string[] = [];

  for (const value of values) {
    if (!value || result.includes(value)) {
      continue;
    }

    result.push(value);
  }

  return result;
}

export default class CollabVectorSource extends VectorSource {

  private _options: CollabVectorSourceOptions;
  private _isLoading = false;
  private _writeUpdateCounter = 0;
  private _cache?: any; // ICacheStorage - avoiding circular dependency
  private _tileLoading = 0;
  private _projectionCode = DEFAULT_VECTOR_PROJECTION_CODE;
  private _extentRetryGeneration = 0;
  private _extentRetryTimers: ReturnType<typeof setTimeout>[] = [];
  private _extentRetryAttempts = new Map<string, number>();
  // The features whose changes the source already listens to: a feature added back must not be listened to twice.
  private _listenedFeatures = new WeakSet<Feature>();

  public table!: Table;
  public localProperties: Record<string, any> = {};

  /** Features that should persist across source reloads (e.g., currently edited features) */
  public preservedFeatures: Collection<Feature> = new Collection<Feature>();

  /** Features tracked for differential synchronization */
  public differentialFeatures: Collection<Feature> = new Collection<Feature>();

  /** Features that have been inserted locally and need to be synced */
  public insertedFeatures: Collection<Feature> = new Collection<Feature>();

  /** Features that have been deleted locally and need to be synced */
  public deletedFeatures: Collection<Feature> = new Collection<Feature>();

  /** Features that have been updated locally and need to be synced */
  public updatedFeatures: Collection<Feature> = new Collection<Feature>();

  constructor(options: CollabVectorSourceOptions) {
    const projectionUtils = new ProjectionUtils();
    projectionUtils.initProjections();

    const superOptions = CollabVectorSource._computeVectorSourceOptions(options);
    super(superOptions);

    this._options = options || ({} as CollabVectorSourceOptions);
    this._cache = options.cache;
    this.localProperties = superOptions.properties || {};

    this._initCollabVectorSource();
  }

  private static _computeVectorSourceOptions(options: CollabVectorSourceOptions): any {
    const opts = options || ({} as CollabVectorSourceOptions);

    if (opts.client === undefined) {
      throw new Error(SOURCE_ERROR_CODES.COLLAB_NO_CLIENT_DEFINED);
    }

    if (opts.table === undefined) {
      throw new Error(SOURCE_ERROR_CODES.COLLAB_NO_TABLE_DEFINED);
    }

    const table = opts.table;
    let strategy = opts.strategy || bbox;
    const cacheNamespace = CollabVectorSource._getCacheNamespace(opts);
    const legacyEditionCacheFile = pathUtils.sanitizeFileName(
      `${table.database}-${table.name}-editions.txt`
    );
    const legacyCacheFallback = opts.legacyCacheFallback !== false;
    const editionCacheFile = cacheNamespace
      ? pathUtils.sanitizeFileName(`${cacheNamespace}-editions.txt`)
      : legacyEditionCacheFile;

    const properties: Record<string, any> = {
      online: opts.online ?? true,
      useCacheWhenOnline: opts.useCacheWhenOnline === true,
      cacheNamespace,
      cacheUrl: opts.cacheUrl,
      editionCacheFile,
      legacyEditionCacheFile:
        legacyCacheFallback && editionCacheFile !== legacyEditionCacheFile
          ? legacyEditionCacheFile
          : undefined,
      legacyCacheFallback,
      formatWKT: new WKT(),
      tiled: false,
      tileGrid: undefined,
      maxReload: undefined,
    };

    if (opts.tileZoom) {
      const tileGrid: TileGrid = createXYZ({
        tileSize: opts.tileSize || COLLAB_VECTOR_DEFAULT_VALUES.TILE_SIZE,
        minZoom: opts.tileZoom,
        maxZoom: opts.tileZoom,
      });
      strategy = tile(tileGrid);

      properties.tiled = true;
      properties.tileGrid = tileGrid;
      properties.maxReload = opts.maxReload;
    }

    return {
      strategy,
      properties,
      features: new Collection(),
      attributions: opts.attribution,
      logo: opts.logo,
      useSpatialIndex: true,
      wrapX: opts.wrapX,
    };
  }

  private static _getCacheNamespace(
    options: CollabVectorSourceOptions
  ): string | undefined {
    const rawNamespace = options.cacheNamespace?.trim();
    if (!rawNamespace) {
      return undefined;
    }

    return pathUtils.sanitizeFileName(rawNamespace);
  }

  private _initCollabVectorSource(): void {
    const table = this._options.table || ({} as Table);
    this.table = table;

    if (table.wfs) {
      table.docURI = table.wfs.replace(/\/gcms\/.*/, '/document/');
    }

    this._options.maxFeatures = this._options.maxFeatures || COLLAB_VECTOR_DEFAULT_VALUES.MAX_FEATURES;
    this._options.tileSize = this._options.tileSize || COLLAB_VECTOR_DEFAULT_VALUES.TILE_SIZE;

    this.localProperties.srsName = this._getTableCRS();

    if (!proj4.defs(this.localProperties.srsName)) {
      console.error(SOURCE_ERROR_CODES.COLLAB_UNKNOWN_PROJECTION, this.localProperties.srsName);
    }

    this.localProperties.featureFilter = this._options.filter ?? {};

    if (table.columns?.detruit) {
      this.localProperties.featureFilter = { detruit: false };
    } else if (table.columns?.gcms_detruit) {
      this.localProperties.featureFilter = { gcms_detruit: false };
    }

    this.preservedFeatures = this._options.preserved ?? new Collection<Feature>();
    this.localProperties.preservedFeatures = this.preservedFeatures;

    this.on('addfeature', (event: any) => {
      if (event?.feature) {
        this.onAddFeature(event.feature as Feature);
      }
    });

    this.on('removefeature', (event: any) => {
      if (event?.feature) {
        this.onDeleteFeature(event.feature as Feature);
      }
    });

    this.loadChanges();
    this.setLoader(this.loaderFn.bind(this));
  }

  public getTable(): Table {
    return this.table;
  }

  public onAddFeature(feature: Feature): void {
    if (!this._listenedFeatures.has(feature)) {
      this._listenedFeatures.add(feature);
      this._listenToGeometryChanges(feature);
      feature.on('propertychange', this.onUpdateFeature.bind(this, feature));
    }

    if (this._isLoading) return;

    // A deleted feature added back, like the undo of a deletion in SketchManager: the deletion is cancelled.
    if (this.deletedFeatures.getArray().includes(feature)) {
      this._cancelDeletion(feature);
      return;
    }

    (feature as any).state = FEATURE_TRANSACTION_STATES.insert;

    const columns = this.table?.columns || {};
    const geometryName = this._getGeometryColumnName();

    for (const columnName in columns) {
      if (columnName !== geometryName && feature.get(columnName) === undefined) {
        feature.set(columnName, null, true);
      }
    }

    this.insertedFeatures.push(feature);
    this.writeChanges();
  }

  /**
   * Gives a deleted feature back the state it had before its deletion: modified if it has changed fields, unchanged otherwise.
   */
  private _cancelDeletion(feature: Feature): void {
    this.removeFeatureFromCollection(this.deletedFeatures, feature);

    const updates = (feature as any).updates || {};
    if (Object.keys(updates).length > 0) {
      (feature as any).state = FEATURE_TRANSACTION_STATES.update;
      this.updatedFeatures.push(feature);
    } else {
      (feature as any).state = undefined;
    }

    this.writeChanges();
  }

  public onDeleteFeature(feature: Feature): void {
    if (this._isLoading) return;

    const featureState = (feature as any).state;

    if (isFeatureState(featureState, FEATURE_TRANSACTION_STATES.insert)) {
      this.removeFeatureFromCollection(this.insertedFeatures, feature);
    } else {
      if (isFeatureState(featureState, FEATURE_TRANSACTION_STATES.update)) {
        this.removeFeatureFromCollection(this.updatedFeatures, feature);
      }
      this.deletedFeatures.push(feature);
    }

    (feature as any).state = FEATURE_TRANSACTION_STATES.delete;
    this.writeChanges();
  }

  public getPendingChangesCount(): number {
    return (
      this.insertedFeatures.getLength() +
      this.updatedFeatures.getLength() +
      this.deletedFeatures.getLength()
    );
  }

  public resetChanges(): void {
    this.insertedFeatures.clear();
    this.deletedFeatures.clear();
    this.updatedFeatures.clear();
    this.preservedFeatures.clear();
    this.reload();
    this.writeChanges(true);
    this._dispatchEditChange();
  }

  /**
   * Sends the local changes to the collaborative API, in transactions of at most 40 actions.
   *
   * Each accepted transaction is removed from the local draft. A transaction in conflict does not
   * stop the next ones: the error thrown at the end gathers the conflicts of every transaction,
   * as `{ status: 'conflicting', conflicts }`.
   *
   * @returns the accepted transactions, or `null` when there is nothing to send
   */
  public async submitChanges(): Promise<unknown[] | null> {
    this.dispatchEvent({ type: 'savestart' } as any);

    const acceptedTransactions: unknown[] = [];

    try {
      const pendingActions = this._getTransactionActions();
      const actions = await this._resolveTransactionDocumentActions(
        pendingActions.map((pendingAction) => pendingAction.action)
      );

      if (!actions.length) {
        this.dispatchEvent({ type: 'saveend' } as any);
        return null;
      }

      const client = this._options.client as any;
      if (typeof client?.addTransaction !== 'function') {
        throw new Error('Collaborative client does not support addTransaction');
      }

      const conflicts: unknown[] = [];

      for (let start = 0; start < actions.length; start += MAX_ACTIONS_PER_TRANSACTION) {
        const end = start + MAX_ACTIONS_PER_TRANSACTION;
        const response = await client.addTransaction(this.table.databaseId, {
          actions: actions.slice(start, end),
          comment: `source vecteur: ${this.table.database}":"${this.table.name}`,
        });
        const transaction = response?.data;

        // The API refuses the whole transaction, so its features stay in the draft.
        if (transaction?.status === 'conflicting') {
          conflicts.push(...transaction.conflicts);
          continue;
        }

        acceptedTransactions.push(transaction);
        for (const pendingAction of pendingActions.slice(start, end)) {
          this._removeSentFeature(pendingAction.feature);
        }
      }

      if (conflicts.length) {
        throw { status: 'conflicting', conflicts };
      }

      this.resetChanges();
      this.dispatchEvent({ type: 'saveend', transactions: acceptedTransactions } as any);
      return acceptedTransactions;
    } catch (error) {
      // The accepted transactions are saved on the server: the draft now only keeps the unsent changes.
      if (acceptedTransactions.length) {
        this.reload();
        this.writeChanges(true);
      }
      this.dispatchEvent({ type: 'saveend', status: 'error', error } as any);
      throw error;
    }
  }

  /** Removes a feature from the local draft once the server has accepted its transaction. */
  private _removeSentFeature(feature: Feature): void {
    this.removeFeatureFromCollection(this.insertedFeatures, feature);
    this.removeFeatureFromCollection(this.updatedFeatures, feature);
    this.removeFeatureFromCollection(this.deletedFeatures, feature);
  }

  private removeFeatureFromCollection(collection: Collection<Feature>, feature: Feature): void {
    const features = collection.getArray();
    const index = features.indexOf(feature);
    if (index > -1) {
      collection.removeAt(index);
    }
  }

  public writeChanges(force = false): void {
    if (!force) {
      this._writeUpdateCounter++;
      setTimeout(() => {
        this.writeChanges(true);
      }, 100);
      return;
    }

    this._writeUpdateCounter--;
    if (this._writeUpdateCounter > 0) return;
    this._writeUpdateCounter = 0;

    const actions = this.getSaveActions(true);
    const editionCacheFile = this.localProperties.editionCacheFile;
    if (!editionCacheFile) return;

    if (this._cache) {
      this._saveEditionCache(editionCacheFile, actions).catch(error => {
        console.error('ERROR: writeChanges on layer', error);
      });
    } else {
      try {
        localStorage.setItem(editionCacheFile, JSON.stringify(actions));
      } catch (error) {
        console.error('ERROR: writeChanges fallback to localStorage', error);
      }
    }

    this._dispatchEditChange();
  }

  public getSaveActions(includeGeometry = true): any {
    const formatWKT = this.localProperties.formatWKT;

    return {
      insert: this.insertedFeatures.getArray().map(f => this.serializeFeature(f, formatWKT, includeGeometry)),
      update: this.updatedFeatures.getArray().map(f => ({
        ...this.serializeFeature(f, formatWKT, includeGeometry),
        // Only the changed fields are sent: keep their list with the draft, or the changes are lost after a restart.
        updates: (f as any).updates || {},
      })),
      delete: this.deletedFeatures.getArray().map(f => this.serializeFeature(f, formatWKT, false))
    };
  }

  private serializeFeature(feature: Feature, formatWKT: WKT, includeGeometry: boolean): any {
    const properties = feature.getProperties();
    const serialized: any = {
      id: feature.getId(),
      properties: {}
    };

    const geometryName = this._getGeometryColumnName();
    for (const key in properties) {
      if (key !== geometryName && key !== 'geometry') {
        serialized.properties[key] = properties[key];
      }
    }

    if (includeGeometry) {
      const geometry = feature.getGeometry();
      if (geometry && formatWKT) {
        serialized.geometry = formatWKT.writeGeometry(geometry);
      }
    }

    return serialized;
  }

  public loadChanges(): void {
    const editionCacheFile = this.localProperties.editionCacheFile;
    if (!editionCacheFile) return;
    const editionCacheKeys = uniqueStrings([
      editionCacheFile,
      this.localProperties.legacyEditionCacheFile,
    ]);

    if (this._cache) {
      this._loadEditionCacheFromCandidates(editionCacheKeys)
        .then(actions => {
          if (actions) {
            this._restoreActions(actions);
          }
        })
        .catch(error => {
          console.error('ERROR: loadChanges on layer', error);
        });
    } else {
      try {
        let cached: string | null = null;
        for (const cacheKey of editionCacheKeys) {
          cached = localStorage.getItem(cacheKey);
          if (cached) {
            break;
          }
        }
        if (cached) {
          const actions = JSON.parse(cached);
          this._restoreActions(actions);
        }
      } catch (error) {
        console.error('ERROR: loadChanges fallback to localStorage', error);
      }
    }
  }

  private _restoreActions(actions: any): void {
    const formatWKT = this.localProperties.formatWKT;

    if (actions.insert && Array.isArray(actions.insert)) {
      actions.insert.forEach((serialized: any) => {
        const feature = this.deserializeFeature(serialized, formatWKT);
        if (feature) {
          (feature as any).state = FEATURE_TRANSACTION_STATES.insert;
          this.insertedFeatures.push(feature);
        }
      });
    }

    if (actions.update && Array.isArray(actions.update)) {
      actions.update.forEach((serialized: any) => {
        const feature = this.deserializeFeature(serialized, formatWKT);
        if (feature) {
          (feature as any).state = FEATURE_TRANSACTION_STATES.update;
          // Drafts saved by version 1.0.7 and older do not keep the list of changed fields.
          (feature as any).updates = serialized.updates ?? this._getEditableFieldsAsUpdated();
          this.updatedFeatures.push(feature);
        }
      });
    }

    if (actions.delete && Array.isArray(actions.delete)) {
      actions.delete.forEach((serialized: any) => {
        const feature = this.deserializeFeature(serialized, formatWKT);
        if (feature) {
          (feature as any).state = FEATURE_TRANSACTION_STATES.delete;
          this.deletedFeatures.push(feature);
        }
      });
    }

    this._dispatchEditChange();
  }

  /**
   * Marks the geometry and every field the user can edit as changed.
   * Used when a draft does not say which fields changed: everything is sent, so no change is lost.
   */
  private _getEditableFieldsAsUpdated(): Record<string, boolean> {
    const updates: Record<string, boolean> = { geometry: true };
    const idName = this._getIdPropertyName();
    const geometryName = this._getGeometryColumnName();

    for (const column of Object.values(this.table.columns)) {
      const isTechnicalField = column.name === idName || column.name === geometryName || column.name.startsWith('gcms_');
      const isReadOnly = column.editable === false || column.readOnly === true;
      if (!isTechnicalField && !isReadOnly) {
        updates[column.name] = true;
      }
    }

    return updates;
  }

  private deserializeFeature(serialized: any, formatWKT: WKT): Feature | null {
    try {
      const feature = new Feature();

      if (serialized.id !== undefined && serialized.id !== null) {
        feature.setId(serialized.id);
      }

      if (serialized.properties) {
        feature.setProperties(serialized.properties);
      }

      if (serialized.geometry && formatWKT) {
        const geometry = formatWKT.readGeometry(serialized.geometry);
        feature.setGeometry(geometry);
      }

      return feature;
    } catch (error) {
      console.error('ERROR: deserializeFeature', error);
      return null;
    }
  }

  /**
   * Marks the geometry as changed when it is edited in place, like the vertices moved by a Modify interaction.
   */
  private _listenToGeometryChanges(feature: Feature): void {
    const geometry = feature.getGeometry();
    if (!geometry) return;

    geometry.on('change', () => {
      const updates = (feature as any).updates || {};
      updates.geometry = true;
      (feature as any).updates = updates;

      feature.dispatchEvent({
        type: 'propertychange',
        target: feature
      } as any);
    });
  }

  private onUpdateFeature(feature: Feature, event?: { key?: string }): void {
    const updatedKey = event?.key;
    const isNewGeometry = updatedKey === feature.getGeometryName();

    // setGeometry() replaces the geometry: the edits of the new one must be followed too.
    if (isNewGeometry) {
      this._listenToGeometryChanges(feature);
    }

    if (this._isLoading) return;

    const featureState = (feature as any).state;

    // A creation is sent with all its fields: only its draft has to be written again.
    if (isFeatureState(featureState, FEATURE_TRANSACTION_STATES.insert)) {
      this.writeChanges();
      return;
    }

    const updates = ((feature as any).updates || {}) as Record<string, boolean>;
    if (isNewGeometry) {
      updates.geometry = true;
    } else if (updatedKey) {
      updates[updatedKey] = true;
    }
    (feature as any).updates = updates;

    if (!isFeatureState(featureState, FEATURE_TRANSACTION_STATES.update)) {
      (feature as any).state = FEATURE_TRANSACTION_STATES.update;
      this.updatedFeatures.push(feature);
    }

    this.writeChanges();
  }

  private _dispatchEditChange(): void {
    this.dispatchEvent({
      type: 'editchange',
      pendingChangesCount: this.getPendingChangesCount(),
    } as any);
  }

  private _getTransactionActions(): PendingTransactionAction[] {
    return [
      ...this._buildTransactionActions(this.insertedFeatures, FEATURE_TRANSACTION_STATES.insert, true),
      ...this._buildTransactionActions(this.deletedFeatures, FEATURE_TRANSACTION_STATES.delete, false),
      ...this._buildTransactionActions(this.updatedFeatures, FEATURE_TRANSACTION_STATES.update, false),
    ];
  }

  private _getDocumentColumnNames(): string[] {
    return Object.entries(this.table.columns)
      .filter(([, column]) => typeof column.type === 'string' && column.type.toLowerCase() === 'document')
      .map(([columnName]) => columnName);
  }

  private async _resolveTransactionDocumentActions(
    actions: Array<Record<string, unknown>>
  ): Promise<Array<Record<string, unknown>>> {
    const documentColumnNames = this._getDocumentColumnNames();
    if (!documentColumnNames.length) {
      return actions;
    }

    const documentManager = new DocumentManager(this._options.client as any);
    const uploadedDocumentIds = new Map<string, string>();

    return Promise.all(actions.map(async (action) => {
      const actionData = action.data;
      if (!actionData || typeof actionData !== 'object') {
        return action;
      }

      const nextData = { ...(actionData as Record<string, unknown>) };

      for (const columnName of documentColumnNames) {
        const value = nextData[columnName];
        if (!isCollaborativeDocumentDraft(value)) {
          continue;
        }

        if (value.file) {
          const cacheKey = JSON.stringify(value.file);
          let documentId = uploadedDocumentIds.get(cacheKey);

          if (!documentId) {
            documentId = await documentManager.addCollaborativeDocument(value.file);
            uploadedDocumentIds.set(cacheKey, documentId);
          }

          nextData[columnName] = documentId;
          continue;
        }

        nextData[columnName] = await documentManager.resolveCollaborativeDocumentValue(value);
      }

      return {
        ...action,
        data: nextData,
      };
    }));
  }

  private _buildTransactionActions(
    collection: Collection<Feature>,
    state: FeatureTransactionState,
    full: boolean
  ): PendingTransactionAction[] {
    return collection.getArray()
      .filter((feature) => isFeatureState((feature as any).state, state))
      .map((feature) => ({
        feature,
        action: {
          data: this._serializeTransactionFeature(feature, full),
          state,
          table: this.table.id,
        },
      }));
  }

  private _serializeTransactionFeature(
    feature: Feature,
    full: boolean
  ): Record<string, unknown> {
    const properties = feature.getProperties();
    const data: Record<string, unknown> = {};
    const geometryName = this._getGeometryColumnName();
    const idName = this._getIdPropertyName();
    const updates = ((feature as any).updates || {}) as Record<string, boolean>;

    if (full) {
      for (const key in properties) {
        if (key !== geometryName && key !== 'geometry') {
          data[key] = properties[key];
        }
      }
    } else {
      const featureId = this._getFeatureIdentifier(feature, idName);
      if (featureId !== undefined && featureId !== null) {
        data[idName] = featureId;
      }

      for (const key in properties) {
        if (key === geometryName || key === 'geometry') {
          continue;
        }

        if (updates[key] || key === 'gcms_fingerprint') {
          data[key] = properties[key];
        }
      }
    }

    if (full || updates.geometry) {
      const geometry = feature.getGeometry();
      const formatWKT = this.localProperties.formatWKT as WKT | undefined;
      if (geometry && formatWKT) {
        const geometryClone = geometry.clone();
        if (this._projectionCode && this.localProperties.srsName) {
          geometryClone.transform(this._projectionCode, this.localProperties.srsName);
        }
        data[geometryName] = formatWKT.writeGeometry(geometryClone);
      }
    }

    return data;
  }

  private async _saveEditionCache(cacheKey: string, actions: any): Promise<void> {
    if (!this._cache) return;

    const metadata = {
      id: `edition:${cacheKey}`,
      name: `Edition Cache: ${this.table.name}`,
      type: 'vector' as const,
      created: new Date(),
      modified: new Date(),
      size: JSON.stringify(actions).length,
      extra: {
        actions
      }
    };

    await this._cache.saveMetadata(metadata.id, metadata);
  }

  private async _loadEditionCache(cacheKey: string): Promise<any | null> {
    if (!this._cache) return null;

    try {
      const metadata = await this._cache.getMetadata(`edition:${cacheKey}`);
      if (metadata && metadata.extra?.actions) {
        return metadata.extra.actions;
      }
      return null;
    } catch (error) {
      console.error('ERROR: _loadEditionCache', error);
      return null;
    }
  }

  private async _loadEditionCacheFromCandidates(
    cacheKeys: string[]
  ): Promise<any | null> {
    for (const cacheKey of cacheKeys) {
      const actions = await this._loadEditionCache(cacheKey);
      if (actions) {
        return actions;
      }
    }

    return null;
  }

  public setLoading(isLoading: boolean): void {
    this._isLoading = isLoading;
  }

  public reload(): void {
    this._isLoading = true;
    this.clear(true);
    this._isLoading = false;
    this.dispatchEvent({ type: 'reload', maxreload: this.localProperties.maxReload } as any);
    this.refresh();
  }

  public refresh(): void {
    this._invalidateExtentRetries();
    super.refresh();
  }

  public loaderFn(
    extent: number[],
    resolution: number,
    projection: any,
    success?: (features: Feature[]) => void,
    failure?: () => void
  ): void {
    void this._loadFeatures(extent, resolution, projection, success, failure);
  }

  private async _loadFeatures(
    extent: number[],
    resolution: number,
    projection: any,
    success?: (features: Feature[]) => void,
    failure?: () => void
  ): Promise<void> {
    const loadGeneration = this._extentRetryGeneration;
    this._projectionCode = typeof projection === 'string'
      ? projection
      : (projection?.getCode?.() || DEFAULT_VECTOR_PROJECTION_CODE);

    if (!proj4.defs(this.localProperties.srsName)) {
      this.dispatchEvent({ type: 'loadend', status: 'error', error: SOURCE_ERROR_CODES.COLLAB_UNKNOWN_PROJECTION } as any);
      if (failure) failure();
      return;
    }

    if (
      this.localProperties.maxReload &&
      this.localProperties.tiled &&
      this._tileLoading === 1 &&
      this.getFeatures().length > this.localProperties.maxReload
    ) {
      this.reload();
    }

    this.dispatchEvent({ type: 'loadstart', remains: ++this._tileLoading } as any);

    try {
      let payload: unknown = [];
      const isOnline = this.localProperties.online !== false;
      const canReadCache = Boolean(
        this.localProperties.cacheUrl || this.localProperties.cacheNamespace
      );
      const useCacheWhenOnline = this.localProperties.useCacheWhenOnline === true;

      if (canReadCache && (!isOnline || useCacheWhenOnline)) {
        payload = await this._loadFromOfflineCache(extent, resolution);
      }

      if (this._countPayloadFeatures(payload) === 0 && isOnline) {
        payload = await this._loadFromOnline(extent);
      }

      const loadedCount = this._countPayloadFeatures(payload);
      const loadedFeatures = this._readFeatures(payload, this._projectionCode);

      const finalFeatures: Feature[] = [];
      loadedFeatures.forEach((feature) => {
        const keptFeature = this._findFeature(feature);
        if (keptFeature) {
          finalFeatures.push(keptFeature);
        }
      });

      const idProperty = this._getIdPropertyName();
      this.insertedFeatures.getArray().forEach((feature) => {
        if (!isFeatureState((feature as any).state, FEATURE_TRANSACTION_STATES.insert)) return;
        if (this._containsFeature(finalFeatures, feature, idProperty)) return;
        // A tiled source keeps its features from one tile to the next: a creation already shown is not added again.
        if (this.localProperties.tiled && this.hasFeature(feature)) return;
        finalFeatures.push(feature);
      });

      this._isLoading = true;
      if (!this.localProperties.tiled) {
        this.clear(true);
      }
      if (finalFeatures.length) {
        this.addFeatures(finalFeatures);
      }
      this._isLoading = false;

      if (isOnline) {
        await this._saveFeaturesToOfflineCache(extent, resolution, finalFeatures);
      }

      this.dispatchEvent({ type: 'loadend', remains: --this._tileLoading } as any);
      if (loadedCount >= (this._options.maxFeatures || COLLAB_VECTOR_DEFAULT_VALUES.MAX_FEATURES)) {
        this.dispatchEvent({ type: 'overload' } as any);
      }

      if (loadGeneration === this._extentRetryGeneration) {
        this._extentRetryAttempts.delete(extent.join(','));
      }
      if (success) success(finalFeatures);
    } catch (error: any) {
      this._isLoading = false;
      this.dispatchEvent({
        type: 'loadend',
        error: error?.message || String(error),
        status: 'error',
        remains: Math.max(0, --this._tileLoading)
      } as any);
      this._failExtentLoad(extent, loadGeneration, failure, error);
    }
  }

  /**
   * OpenLayers marks the extent loaded as soon as the loader starts, and does not undo that when `failure` runs.
   * A failed tile is loaded again up to three times. After that, the extent stays marked loaded until a refresh.
   */
  private _failExtentLoad(
    extent: number[],
    loadGeneration: number,
    failure?: () => void,
    error?: unknown
  ): void {
    if (failure) failure();
    if (loadGeneration !== this._extentRetryGeneration) return;
    if (error instanceof Error && error.message === 'Table WFS URL is missing') return;

    const key = extent.join(',');
    const attempt = this._extentRetryAttempts.get(key) ?? 0;
    if (attempt >= MAX_FAILED_EXTENT_RETRIES) return;

    this._extentRetryAttempts.set(key, attempt + 1);
    const timer = setTimeout(() => {
      this._extentRetryTimers = this._extentRetryTimers.filter((candidate) => candidate !== timer);
      if (loadGeneration !== this._extentRetryGeneration) return;
      this.removeLoadedExtent(extent);
      this.changed();
    }, FAILED_EXTENT_RETRY_MS * 2 ** attempt);
    this._extentRetryTimers.push(timer);
  }

  private _invalidateExtentRetries(): void {
    this._extentRetryGeneration += 1;
    this._extentRetryAttempts.clear();
    for (const timer of this._extentRetryTimers) {
      clearTimeout(timer);
    }
    this._extentRetryTimers = [];
  }

  private async _loadFromOnline(extent: number[]): Promise<unknown> {
    const parameters = this.getWFSParams(extent, this._projectionCode);

    if (!this.table?.wfs) {
      throw new Error('Table WFS URL is missing');
    }

    const response = await (this._options.client as any).doRequest(this.table.wfs, 'get', null, parameters);
    return response.data;
  }

  private async _loadFromOfflineCache(extent: number[], resolution: number): Promise<unknown> {
    if (!this._cache || typeof this._cache.loadFeatures !== 'function') {
      return [];
    }

    const keys = this._getOfflineCacheKeys(extent, resolution, true);

    for (const key of keys) {
      try {
        const cachedFeatures = await this._cache.loadFeatures(key);
        if (Array.isArray(cachedFeatures) && cachedFeatures.length) {
          return cachedFeatures;
        }
      } catch {
        // Try next key
      }
    }

    return [];
  }

  private async _saveFeaturesToOfflineCache(extent: number[], resolution: number, features: Feature[]): Promise<void> {
    if (!this._cache || typeof this._cache.saveFeatures !== 'function') {
      return;
    }

    const keys = this._getOfflineCacheKeys(extent, resolution);
    if (!keys.length) return;

    try {
      await this._cache.saveFeatures(keys[0], features);
    } catch {
      // Offline cache is best effort
    }
  }

  public getCacheNamespace(): string {
    return this.localProperties.cacheNamespace || this._getLegacyCacheNamespace();
  }

  public getOfflineCacheKeys(extent: number[], resolution: number): string[] {
    return this._getOfflineCacheKeys(extent, resolution);
  }

  private _getOfflineCacheKeys(
    extent: number[],
    resolution: number,
    includeLegacyFallback = false
  ): string[] {
    const legacyBaseKey = this._getLegacyCacheNamespace();
    const allowLegacyFallback = this.localProperties.legacyCacheFallback !== false;
    const baseKeys = uniqueStrings([
      this.localProperties.cacheNamespace || legacyBaseKey,
      includeLegacyFallback && allowLegacyFallback ? legacyBaseKey : undefined,
    ]);
    const tileGrid: TileGrid | undefined = this.localProperties.tileGrid;

    if (!tileGrid) {
      return baseKeys;
    }

    const tileCoord = tileGrid.getTileCoordForCoordAndResolution(getCenter(extent as any), resolution);
    return uniqueStrings(
      baseKeys.flatMap((baseKey) => [`${baseKey}:${tileCoord.join('-')}`, baseKey])
    );
  }

  private _getLegacyCacheNamespace(): string {
    return `${this.table.database}:${this.table.name}`;
  }

  public getWFSParams(extent: number[], projectionCode: string): Record<string, unknown> {
    const bboxExtent = transformExtent(extent, projectionCode, this.localProperties.srsName);

    const outputFormat = this._options.outputFormat || 'JSON';

    return {
      service: 'WFS',
      request: 'GetFeature',
      outputFormat,
      typeName: this.table.name,
      bbox: bboxExtent.join(','),
      filter: JSON.stringify(this.localProperties.featureFilter || {}),
      maxFeatures: this._options.maxFeatures || COLLAB_VECTOR_DEFAULT_VALUES.MAX_FEATURES,
      version: '1.1.0'
    };
  }

  private _countPayloadFeatures(payload: unknown): number {
    if (Array.isArray(payload)) {
      return payload.length;
    }

    if (!payload || typeof payload !== 'object') {
      return 0;
    }

    const objectPayload = payload as Record<string, unknown>;

    if (objectPayload.type === 'FeatureCollection' && Array.isArray(objectPayload.features)) {
      return objectPayload.features.length;
    }

    if (Array.isArray(objectPayload.features)) return objectPayload.features.length;
    if (Array.isArray(objectPayload.data)) return objectPayload.data.length;
    if (Array.isArray(objectPayload.rows)) return objectPayload.rows.length;
    if (Array.isArray(objectPayload.items)) return objectPayload.items.length;

    return 0;
  }

  private _readFeatures(data: unknown, projectionCode: string): Feature[] {
    if (!data) {
      return [];
    }

    if (Array.isArray(data) && data.every((item) => item instanceof Feature)) {
      return data as Feature[];
    }

    let payload: unknown = data;
    if (typeof payload === 'string') {
      try {
        payload = JSON.parse(payload);
      } catch {
        return [];
      }
    }

    if (this._isGeoJSONPayload(payload)) {
      return new GeoJSON().readFeatures(payload as object, {
        dataProjection: this.localProperties.srsName,
        featureProjection: projectionCode,
      });
    }

    const items = this._extractItemsFromPayload(payload);
    if (!items.length) {
      return [];
    }

    const features: Feature[] = [];
    const geometryName = this._getGeometryColumnName();

    for (const item of items) {
      const geometryValue = item[geometryName] ?? item.geometry;
      if (!geometryValue) continue;

      const feature = this.createFeatureFromGeom(geometryValue, projectionCode);
      if (!feature) continue;

      const properties = { ...item };
      delete properties[geometryName];
      delete properties.geometry;
      feature.setProperties(properties, true);

      features.push(feature);
    }

    return features;
  }

  public createFeatureFromGeom(geom: unknown, projectionCode: string): Feature<Geometry> | null {
    if (!geom) {
      return null;
    }

    if (typeof geom === 'object' && geom !== null && 'type' in (geom as any)) {
      try {
        const geometry = new GeoJSON().readGeometry(geom as object, {
          dataProjection: this.localProperties.srsName,
          featureProjection: projectionCode
        });
        if (!geometry) {
          return null;
        }
        return new Feature({ geometry }) as Feature<Geometry>;
      } catch {
        return null;
      }
    }

    if (typeof geom === 'string') {
      const formatWKT = this.localProperties.formatWKT as WKT;
      const cleanedWKT = this._keepXYOfWKT(geom);

      try {
        return formatWKT.readFeature(cleanedWKT, {
          dataProjection: this.localProperties.srsName,
          featureProjection: projectionCode
        }) as Feature<Geometry>;
      } catch {
        return null;
      }
    }

    return null;
  }

  /**
   * Keeps only the x and the y of each point of a WKT geometry: "LINESTRING(1 2 3,4 5 6)" => "LINESTRING(1 2,4 5)".
   * The points are listed between the innermost parentheses, separated by commas.
   * A list cut into points rather than one expression for "x y z": its time grew with the square of the length of a number.
   */
  private _keepXYOfWKT(wkt: string): string {
    return wkt.replace(/\(([^()]*)\)/g, (_list: string, points: string) => {
      const pointsXY = points.split(',').map((point) => point.trim().split(/\s+/).slice(0, 2).join(' '));
      return '(' + pointsXY.join(',') + ')';
    });
  }

  private _isGeoJSONPayload(payload: unknown): boolean {
    if (!payload || typeof payload !== 'object') {
      return false;
    }

    const objectPayload = payload as Record<string, unknown>;
    return objectPayload.type === 'FeatureCollection' || objectPayload.type === 'Feature';
  }

  private _extractItemsFromPayload(payload: unknown): Array<Record<string, any>> {
    if (Array.isArray(payload)) {
      return payload as Array<Record<string, any>>;
    }

    if (!payload || typeof payload !== 'object') {
      return [];
    }

    const objectPayload = payload as Record<string, unknown>;

    if (Array.isArray(objectPayload.data)) {
      return objectPayload.data as Array<Record<string, any>>;
    }

    if (Array.isArray(objectPayload.rows)) {
      return objectPayload.rows as Array<Record<string, any>>;
    }

    if (Array.isArray(objectPayload.items)) {
      return objectPayload.items as Array<Record<string, any>>;
    }

    if (Array.isArray(objectPayload.features)) {
      return objectPayload.features as Array<Record<string, any>>;
    }

    return [];
  }

  private _findFeature(feature: Feature): Feature | null {
    const idProperty = this._getIdPropertyName();
    const featureIdValue = this._getFeatureIdentifier(feature, idProperty);

    if (this.localProperties.tiled && this._featureExistsInSource(feature, idProperty, featureIdValue)) {
      return null;
    }

    if (this._findFeatureInCollection(this.deletedFeatures, idProperty, featureIdValue)) {
      return null;
    }

    const updatedFeature = this._findFeatureInCollection(this.updatedFeatures, idProperty, featureIdValue);
    if (updatedFeature) {
      return updatedFeature;
    }

    const differentialFeature = this._findFeatureInCollection(this.differentialFeatures, idProperty, featureIdValue);
    if (differentialFeature) {
      if (differentialFeature.get('detruit') || differentialFeature.get('gcms_detruit')) {
        return null;
      }
      return differentialFeature;
    }

    const preservedFeature = this._findFeatureInCollection(this.preservedFeatures, idProperty, featureIdValue);
    if (preservedFeature) {
      return preservedFeature;
    }

    return feature;
  }

  private _featureExistsInSource(feature: Feature, idProperty: string, featureIdValue: unknown): boolean {
    if (featureIdValue !== undefined && featureIdValue !== null) {
      return this.getFeatures().some((existing) =>
        this._featureIdentifiersMatch(this._getFeatureIdentifier(existing, idProperty), featureIdValue)
      );
    }

    const geometry = feature.getGeometry();
    if (!geometry) {
      return false;
    }

    const extent = geometry.getExtent();
    const nearbyFeatures = this.getFeaturesInExtent([
      extent[0] - 0.1,
      extent[1] - 0.1,
      extent[2] + 0.1,
      extent[3] + 0.1
    ]);

    return nearbyFeatures.length > 0;
  }

  private _findFeatureInCollection(
    collection: Collection<Feature>,
    idProperty: string,
    featureIdValue: unknown
  ): Feature | null {
    const features = collection.getArray();

    if (featureIdValue === undefined || featureIdValue === null) {
      return null;
    }

    for (const feature of features) {
      const idValue = this._getFeatureIdentifier(feature, idProperty);
      if (this._featureIdentifiersMatch(idValue, featureIdValue)) {
        return feature;
      }
    }

    return null;
  }

  private _containsFeature(features: Feature[], candidate: Feature, idProperty: string): boolean {
    const candidateId = this._getFeatureIdentifier(candidate, idProperty);

    if (candidateId !== undefined && candidateId !== null) {
      return features.some((feature) =>
        this._featureIdentifiersMatch(this._getFeatureIdentifier(feature, idProperty), candidateId)
      );
    }

    return features.includes(candidate);
  }

  private _getFeatureIdentifier(feature: Feature, idProperty: string): unknown {
    const propertyId = feature.get(idProperty);
    if (propertyId !== undefined && propertyId !== null) {
      return propertyId;
    }

    const featureId = feature.getId();
    if (featureId !== undefined && featureId !== null) {
      return featureId;
    }

    return undefined;
  }

  private _featureIdentifiersMatch(left: unknown, right: unknown): boolean {
    if (left === undefined || left === null || right === undefined || right === null) {
      return false;
    }

    return String(left) === String(right);
  }

  private _getIdPropertyName(): string {
    return this.table?.idName || 'id';
  }

  private _getGeometryColumnName(): string {
    return this.table?.geometryName || 'geometry';
  }

  private _getTableCRS(): string {
    const geometryName = this._getGeometryColumnName();
    const column = this.table?.columns?.[geometryName] as any;
    return column?.crs || COLLAB_VECTOR_DEFAULT_VALUES.SRS_NAME;
  }

}
