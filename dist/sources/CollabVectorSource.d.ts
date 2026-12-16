/**
 * CollabVectorSource - OpenLayers source for collaborative vector layers
 * @migrated from ol/source/CollabVector.js of the CordovApp module
 */
import VectorSource from 'ol/source/Vector';
import { Collection, Feature } from 'ol';
import { Geometry } from 'ol/geom';
import { CollabVectorSourceOptions } from './types';
import { Table } from '../collaborative/types';
export default class CollabVectorSource extends VectorSource {
    private _options;
    private _isLoading;
    private _writeUpdateCounter;
    private _cache?;
    private _tileLoading;
    private _projectionCode;
    private _extentRetryGeneration;
    private _extentRetryTimers;
    private _extentRetryAttempts;
    private _listenedFeatures;
    table: Table;
    localProperties: Record<string, any>;
    /** Features that should persist across source reloads (e.g., currently edited features) */
    preservedFeatures: Collection<Feature>;
    /** Features tracked for differential synchronization */
    differentialFeatures: Collection<Feature>;
    /** Features that have been inserted locally and need to be synced */
    insertedFeatures: Collection<Feature>;
    /** Features that have been deleted locally and need to be synced */
    deletedFeatures: Collection<Feature>;
    /** Features that have been updated locally and need to be synced */
    updatedFeatures: Collection<Feature>;
    constructor(options: CollabVectorSourceOptions);
    private static _computeVectorSourceOptions;
    private static _getCacheNamespace;
    private _initCollabVectorSource;
    getTable(): Table;
    onAddFeature(feature: Feature): void;
    /**
     * Gives a deleted feature back the state it had before its deletion: modified if it has changed fields, unchanged otherwise.
     */
    private _cancelDeletion;
    onDeleteFeature(feature: Feature): void;
    getPendingChangesCount(): number;
    resetChanges(): void;
    /**
     * Sends the local changes to the collaborative API, in transactions of at most 40 actions.
     *
     * Each accepted transaction is removed from the local draft. A transaction in conflict does not
     * stop the next ones: the error thrown at the end gathers the conflicts of every transaction,
     * as `{ status: 'conflicting', conflicts }`.
     *
     * @returns the accepted transactions, or `null` when there is nothing to send
     */
    submitChanges(): Promise<unknown[] | null>;
    /** Removes a feature from the local draft once the server has accepted its transaction. */
    private _removeSentFeature;
    private removeFeatureFromCollection;
    writeChanges(force?: boolean): void;
    getSaveActions(includeGeometry?: boolean): any;
    private serializeFeature;
    loadChanges(): void;
    private _restoreActions;
    /**
     * Marks the geometry and every field the user can edit as changed.
     * Used when a draft does not say which fields changed: everything is sent, so no change is lost.
     */
    private _getEditableFieldsAsUpdated;
    private deserializeFeature;
    /**
     * Marks the geometry as changed when it is edited in place, like the vertices moved by a Modify interaction.
     */
    private _listenToGeometryChanges;
    private onUpdateFeature;
    private _dispatchEditChange;
    private _getTransactionActions;
    private _getDocumentColumnNames;
    private _resolveTransactionDocumentActions;
    private _buildTransactionActions;
    private _serializeTransactionFeature;
    private _saveEditionCache;
    private _loadEditionCache;
    private _loadEditionCacheFromCandidates;
    setLoading(isLoading: boolean): void;
    reload(): void;
    refresh(): void;
    loaderFn(extent: number[], resolution: number, projection: any, success?: (features: Feature[]) => void, failure?: () => void): void;
    private _loadFeatures;
    /**
     * OpenLayers marks the extent loaded as soon as the loader starts, and does not undo that when `failure` runs.
     * A failed tile is loaded again up to three times. After that, the extent stays marked loaded until a refresh.
     */
    private _failExtentLoad;
    private _invalidateExtentRetries;
    private _loadFromOnline;
    private _loadFromOfflineCache;
    private _saveFeaturesToOfflineCache;
    getCacheNamespace(): string;
    getOfflineCacheKeys(extent: number[], resolution: number): string[];
    private _getOfflineCacheKeys;
    private _getLegacyCacheNamespace;
    getWFSParams(extent: number[], projectionCode: string): Record<string, unknown>;
    private _countPayloadFeatures;
    private _readFeatures;
    createFeatureFromGeom(geom: unknown, projectionCode: string): Feature<Geometry> | null;
    /**
     * Keeps only the x and the y of each point of a WKT geometry: "LINESTRING(1 2 3,4 5 6)" => "LINESTRING(1 2,4 5)".
     * The points are listed between the innermost parentheses, separated by commas.
     * A list cut into points rather than one expression for "x y z": its time grew with the square of the length of a number.
     */
    private _keepXYOfWKT;
    private _isGeoJSONPayload;
    private _extractItemsFromPayload;
    private _findFeature;
    private _featureExistsInSource;
    private _findFeatureInCollection;
    private _containsFeature;
    private _getFeatureIdentifier;
    private _featureIdentifiersMatch;
    private _getIdPropertyName;
    private _getGeometryColumnName;
    private _getTableCRS;
}
//# sourceMappingURL=CollabVectorSource.d.ts.map