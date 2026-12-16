import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { Collection } from 'ol';
import Feature from 'ol/Feature';
import WKT from 'ol/format/WKT';
import { LineString, Point } from 'ol/geom';
import type { SimpleGeometry } from 'ol/geom';
import { get as getProjection, transform, transformExtent } from 'ol/proj';

import CollabVectorSource from '@/sources/CollabVectorSource';
import type { CollaborativeDocumentDraft } from '@/collaborative/DocumentManager';
import type { Table, TableColumn } from '@/collaborative/types';
import type { CollabVectorSourceOptions } from '@/sources/types';
import { asApiClient, column, createCollabClient, tableWith } from '../../helpers/collabClient';
import type { FakeCollabClient } from '../../helpers/collabClient';

const EDITION_FILE = 'bduni-troncon_de_route-editions.txt';
const EXTENT = [100, 100, 200, 200];
const PROJECTION = getProjection('EPSG:3857')!;
const PHOTO = { name: 'photo.jpg', mimeType: 'image/jpeg', contentBase64: btoa('jpeg bytes') };

/** An in-memory localStorage: Node has none, and the source keeps its draft there when it has no cache. */
function createLocalStorage() {
  const items = new Map<string, string>();
  return {
    getItem: vi.fn((key: string) => items.get(key) ?? null),
    setItem: vi.fn((key: string, value: string) => {
      items.set(key, value);
    }),
  };
}

/** An in-memory cache storage, with the methods of ICacheStorage the source uses. */
function createCacheStorage() {
  const metadata = new Map<string, any>();
  const features = new Map<string, Feature[]>();
  return {
    metadata,
    features,
    saveMetadata: vi.fn(async (key: string, data: any) => {
      metadata.set(key, data);
    }),
    getMetadata: vi.fn(async (key: string) => metadata.get(key) ?? null),
    saveFeatures: vi.fn(async (key: string, list: Feature[]) => {
      features.set(key, list);
    }),
    loadFeatures: vi.fn(async (key: string) => features.get(key) ?? []),
  };
}

function createSource(options: Partial<CollabVectorSourceOptions> = {}) {
  const client = createCollabClient();
  const source = new CollabVectorSource({ client: asApiClient(client), table: tableWith(), ...options });
  return { source, client };
}

function tableWithColumns(columns: Record<string, TableColumn>): Table {
  return tableWith({ columns: { ...tableWith().columns, ...columns } });
}

function tableInProjection(crs: string): Table {
  return tableWithColumns({ geometrie: column('geometrie', { type: 'geometry', crs }) });
}

function tableWithPhoto(): Table {
  // The API also has document columns, which the type of TableColumn does not list.
  return tableWithColumns({ photo: column('photo', { type: 'document' as TableColumn['type'] }) });
}

/** A road section as the server sends it: with its identifier and its fingerprint. */
function serverRoad(values: Record<string, unknown> = {}): Feature {
  return new Feature({
    geometry: new LineString([[100, 100], [150, 150]]),
    cleabs: 'TRONROUT0001',
    nature: 'Route',
    importance: 3,
    gcms_fingerprint: 'fp-1',
    ...values,
  });
}

/** A road section drawn by the user: it has no identifier yet. */
function newRoad(values: Record<string, unknown> = {}): Feature {
  return new Feature({ geometry: new LineString([[100, 100], [150, 150]]), nature: 'Chemin', ...values });
}

function newRoads(count: number): Feature[] {
  return Array.from({ length: count }, (_, index) => newRoad({ nature: `Chemin ${index}` }));
}

/** An object of the road table, as the WFS of the collaborative API sends it. */
function roadItem(values: Record<string, unknown> = {}) {
  return {
    cleabs: 'TRONROUT0001',
    nature: 'Route',
    importance: 3,
    gcms_fingerprint: 'fp-1',
    geometrie: 'LINESTRING(100 100,150 150)',
    ...values,
  };
}

function documentDraft(values: Partial<CollaborativeDocumentDraft>): CollaborativeDocumentDraft {
  return { kind: 'document', documentId: null, file: null, removed: false, ...values };
}

/** Adds features the way the loader does: the features read from the server are not local changes. */
function addServerFeatures(source: CollabVectorSource, features: Feature[]) {
  source.setLoading(true);
  source.addFeatures(features);
  source.setLoading(false);
}

/** The source writes its draft 100 ms after the last change. */
async function waitForDraftWrite() {
  await vi.advanceTimersByTimeAsync(100);
}

/** Lets the pending promises of the source settle, like reading the cache or loading a tile, without moving the clock. */
async function flushPromises() {
  await vi.advanceTimersByTimeAsync(0);
}

/** Asks the source to load an extent, as the map does when it renders, and waits for the end of the load. */
async function loadExtent(source: CollabVectorSource, extent = EXTENT) {
  source.loadFeatures(extent, 1, PROJECTION);
  await flushPromises();
}

/** Records the custom events of the source, like `saveend`, which the OpenLayers types do not know. */
function recordEvents(source: CollabVectorSource, type: string): any[] {
  const events: any[] = [];
  source.addEventListener(type, (event) => {
    events.push(event);
  });
  return events;
}

function readDraft(file = EDITION_FILE) {
  return JSON.parse(localStorage.getItem(file) ?? 'null');
}

function sentActions(client: FakeCollabClient, transaction = 0) {
  return client.addTransaction.mock.calls[transaction][1].actions;
}

function readWKT(wkt: string): number[][] {
  return (new WKT().readGeometry(wkt) as LineString).getCoordinates();
}

describe('CollabVectorSource', () => {
  beforeEach(() => {
    // The source writes its draft in a timer after each change: fake timers keep these writes inside the test.
    vi.useFakeTimers();
    vi.stubGlobal('localStorage', createLocalStorage());
  });

  afterEach(() => {
    vi.useRealTimers();
  });

  describe('constructor', () => {
    it('refuses to start without a client', () => {
      expect(() => new CollabVectorSource({ table: tableWith() } as CollabVectorSourceOptions))
        .toThrow('Client must be defined');
    });

    it('refuses to start without a table', () => {
      expect(() => new CollabVectorSource({ client: asApiClient(createCollabClient()) } as CollabVectorSourceOptions))
        .toThrow('Table must be defined');
    });

    it('keeps the table, with the address of its documents taken from its WFS address', () => {
      const table = tableWith();

      const { source } = createSource({ table });

      expect(source.getTable()).toBe(table);
      expect(table.docURI).toBe('https://espacecollaboratif.ign.fr/document/');
    });

    it('reads the projection of the table from its geometry column, Lambert 93 by default', () => {
      const { source } = createSource({ table: tableInProjection('EPSG:2154') });
      const { source: sourceWithoutProjection } = createSource({
        table: tableWithColumns({ geometrie: column('geometrie', { type: 'geometry' }) }),
      });

      expect(source.localProperties.srsName).toBe('EPSG:2154');
      expect(sourceWithoutProjection.localProperties.srsName).toBe('IGNF:LAMB93');
    });

    it('reports a table projection that proj4 does not know', () => {
      const consoleError = vi.spyOn(console, 'error').mockImplementation(() => {});

      createSource({ table: tableInProjection('EPSG:9999') });

      expect(consoleError).toHaveBeenCalledWith('Projection inconnue', 'EPSG:9999');
    });
  });

  describe('addFeature', () => {
    it('records a feature drawn by the user as a creation', () => {
      const { source } = createSource();
      const road = newRoad();

      source.addFeature(road);

      expect(source.insertedFeatures.getArray()).toEqual([road]);
      expect(source.getPendingChangesCount()).toBe(1);
    });

    it('gives a null value to the columns the feature does not fill, except the geometry', () => {
      const { source } = createSource();
      const road = newRoad();

      source.addFeature(road);

      expect(road.get('nature')).toBe('Chemin');
      expect(road.get('cleabs')).toBeNull();
      expect(road.get('importance')).toBeNull();
      expect(road.getProperties()).not.toHaveProperty('geometrie');
    });

    it('does not record the features read from the server', () => {
      const { source } = createSource();

      addServerFeatures(source, [serverRoad()]);

      expect(source.getFeatures()).toHaveLength(1);
      expect(source.getPendingChangesCount()).toBe(0);
    });
  });

  describe('feature changes', () => {
    it('records the change of a field of a server feature as a modification of that field', () => {
      const { source } = createSource();
      const road = serverRoad();
      addServerFeatures(source, [road]);

      road.set('nature', 'Chemin');

      expect(source.updatedFeatures.getArray()).toEqual([road]);
      expect(source.getSaveActions().update[0].updates).toEqual({ nature: true });
    });

    it('records the change of the geometry of a server feature', () => {
      const { source } = createSource();
      const road = serverRoad();
      addServerFeatures(source, [road]);

      (road.getGeometry() as LineString).setCoordinates([[100, 100], [160, 160]]);

      expect(source.getSaveActions().update[0].updates).toEqual({ geometry: true });
    });

    it('records a feature changed several times as one modification', () => {
      const { source } = createSource();
      const road = serverRoad();
      addServerFeatures(source, [road]);

      road.set('nature', 'Chemin');
      road.set('importance', 4);

      expect(source.getPendingChangesCount()).toBe(1);
      expect(source.getSaveActions().update[0].updates).toEqual({ nature: true, importance: true });
    });

    it('keeps a creation as a creation when it changes', () => {
      const { source } = createSource();
      const road = newRoad();
      source.addFeature(road);

      road.set('nature', 'Sentier');

      expect(source.insertedFeatures.getArray()).toEqual([road]);
      expect(source.updatedFeatures.getLength()).toBe(0);
    });

    // The form of the application fills the fields of a creation after it is drawn: these values must survive a restart.
    it('writes the draft again when a field of a creation changes', async () => {
      const { source } = createSource();
      source.addFeature(newRoad());
      await waitForDraftWrite();

      source.getFeatures()[0].set('nature', 'Sentier');
      await waitForDraftWrite();

      expect(readDraft().insert[0].properties.nature).toBe('Sentier');
    });

    it('writes the draft again when the geometry of a creation is edited', async () => {
      const { source } = createSource();
      const road = newRoad();
      source.addFeature(road);
      await waitForDraftWrite();

      (road.getGeometry() as LineString).setCoordinates([[100, 100], [170, 170]]);
      await waitForDraftWrite();

      expect(readDraft().insert[0].geometry).toBe('LINESTRING(100 100,170 170)');
    });

    // The undo of SketchManager puts the previous geometry back with setGeometry().
    it('records a geometry replaced with setGeometry, and writes it in the draft', async () => {
      const { source } = createSource();
      const road = serverRoad();
      addServerFeatures(source, [road]);

      road.setGeometry(new LineString([[100, 100], [180, 180]]));
      await waitForDraftWrite();

      expect(source.getSaveActions().update[0].updates).toEqual({ geometry: true });
      expect(readDraft().update[0].geometry).toBe('LINESTRING(100 100,180 180)');
    });

    it('follows the edits of a geometry replaced with setGeometry', async () => {
      const { source } = createSource();
      const road = serverRoad();
      addServerFeatures(source, [road]);
      road.setGeometry(new LineString([[100, 100], [180, 180]]));
      await waitForDraftWrite();

      (road.getGeometry() as LineString).setCoordinates([[100, 100], [190, 190]]);
      await waitForDraftWrite();

      expect(readDraft().update[0].geometry).toBe('LINESTRING(100 100,190 190)');
    });

    it('ignores the changes made while the source is loading', () => {
      const { source } = createSource();
      const road = serverRoad();
      addServerFeatures(source, [road]);

      source.setLoading(true);
      road.set('nature', 'Chemin');
      source.setLoading(false);

      expect(source.getPendingChangesCount()).toBe(0);
    });
  });

  describe('removeFeature', () => {
    // The undo of a deletion in SketchManager adds the deleted feature back to the source.
    it('cancels the deletion of a feature added back', async () => {
      const { source } = createSource();
      const road = serverRoad();
      addServerFeatures(source, [road]);
      source.removeFeature(road);

      source.addFeature(road);
      await waitForDraftWrite();

      expect(source.getPendingChangesCount()).toBe(0);
      expect(readDraft()).toEqual({ insert: [], update: [], delete: [] });
    });

    it('gives its modifications back to a modified feature added back after its deletion', () => {
      const { source } = createSource();
      const road = serverRoad();
      addServerFeatures(source, [road]);
      road.set('nature', 'Chemin');
      source.removeFeature(road);

      source.addFeature(road);

      expect(source.deletedFeatures.getLength()).toBe(0);
      expect(source.updatedFeatures.getArray()).toEqual([road]);
      expect(source.getSaveActions().update[0].updates).toEqual({ nature: true });
    });

    it('listens only once to the changes of a feature added back', () => {
      const { source } = createSource();
      const road = serverRoad();
      addServerFeatures(source, [road]);
      source.removeFeature(road);
      source.addFeature(road);
      const writeChanges = vi.spyOn(source, 'writeChanges');

      road.set('nature', 'Chemin');

      expect(source.updatedFeatures.getArray()).toEqual([road]);
      expect(writeChanges).toHaveBeenCalledTimes(1);
    });

    it('records the removal of a server feature as a deletion', () => {
      const { source } = createSource();
      const road = serverRoad();
      addServerFeatures(source, [road]);

      source.removeFeature(road);

      expect(source.deletedFeatures.getArray()).toEqual([road]);
      expect(source.getPendingChangesCount()).toBe(1);
    });

    it('forgets a creation removed before it is sent', () => {
      const { source } = createSource();
      const road = newRoad();
      source.addFeature(road);

      source.removeFeature(road);

      expect(source.getPendingChangesCount()).toBe(0);
    });

    it('turns a modification into a deletion', () => {
      const { source } = createSource();
      const road = serverRoad();
      addServerFeatures(source, [road]);
      road.set('nature', 'Chemin');

      source.removeFeature(road);

      expect(source.updatedFeatures.getLength()).toBe(0);
      expect(source.deletedFeatures.getArray()).toEqual([road]);
    });
  });

  describe('getSaveActions', () => {
    it('describes the creations and the modifications with their WKT geometry, and the deletions without it', () => {
      const { source } = createSource();
      const updated = serverRoad();
      const deleted = serverRoad({ cleabs: 'TRONROUT0002' });
      addServerFeatures(source, [updated, deleted]);
      source.addFeature(newRoad());
      updated.set('nature', 'Chemin');
      source.removeFeature(deleted);

      const actions = source.getSaveActions();

      expect(actions.insert[0].geometry).toBe('LINESTRING(100 100,150 150)');
      expect(actions.insert[0].properties).toMatchObject({ nature: 'Chemin', cleabs: null });
      expect(actions.update[0]).toEqual({
        id: undefined,
        properties: { cleabs: 'TRONROUT0001', nature: 'Chemin', importance: 3, gcms_fingerprint: 'fp-1' },
        geometry: 'LINESTRING(100 100,150 150)',
        updates: { nature: true },
      });
      expect(actions.delete[0]).not.toHaveProperty('geometry');
      expect(actions.delete[0].properties.cleabs).toBe('TRONROUT0002');
    });

    it('leaves out the geometries when asked', () => {
      const { source } = createSource();
      source.addFeature(newRoad());

      expect(source.getSaveActions(false).insert[0]).not.toHaveProperty('geometry');
    });
  });

  describe('writeChanges', () => {
    it('writes the draft in localStorage 100 ms after the last change', async () => {
      const { source } = createSource();

      source.addFeature(newRoad());
      source.addFeature(newRoad());
      await vi.advanceTimersByTimeAsync(99);
      expect(localStorage.setItem).not.toHaveBeenCalled();

      await vi.advanceTimersByTimeAsync(1);
      expect(localStorage.setItem).toHaveBeenCalledTimes(1);
      expect(readDraft().insert).toHaveLength(2);
    });

    it('announces the number of pending changes once the draft is written', async () => {
      const { source } = createSource();
      const editChanges = recordEvents(source, 'editchange');

      source.addFeature(newRoad());
      await waitForDraftWrite();

      expect(editChanges).toHaveLength(1);
      expect(editChanges[0].pendingChangesCount).toBe(1);
    });

    it('writes the draft in the cache storage when the source has one', async () => {
      const cache = createCacheStorage();
      const { source } = createSource({ cache });

      source.addFeature(newRoad());
      await waitForDraftWrite();

      const draft = cache.metadata.get(`edition:${EDITION_FILE}`);
      expect(draft.extra.actions.insert).toHaveLength(1);
      expect(localStorage.setItem).not.toHaveBeenCalled();
    });

    it('names the draft after the cache namespace when there is one', async () => {
      const { source } = createSource({ cacheNamespace: 'communaute-5' });

      source.addFeature(newRoad());
      await waitForDraftWrite();

      expect(readDraft('communaute-5-editions.txt').insert).toHaveLength(1);
      expect(readDraft()).toBeNull();
    });

    it('keeps the changes in memory when the draft cannot be written', async () => {
      const consoleError = vi.spyOn(console, 'error').mockImplementation(() => {});
      const cache = createCacheStorage();
      cache.saveMetadata.mockRejectedValue(new Error('Disk full'));
      const { source } = createSource({ cache });

      source.addFeature(newRoad());
      await waitForDraftWrite();

      expect(source.getPendingChangesCount()).toBe(1);
      expect(consoleError).toHaveBeenCalledWith('ERROR: writeChanges on layer', expect.any(Error));
    });
  });

  describe('loadChanges', () => {
    it('restores the creations, the modifications and the deletions of the draft', async () => {
      const { source } = createSource();
      const updated = serverRoad();
      // A feature read from a GeoJSON answer carries its identifier as OpenLayers id.
      const deleted = serverRoad({ cleabs: undefined });
      deleted.setId('TRONROUT0002');
      addServerFeatures(source, [updated, deleted]);
      source.addFeature(newRoad());
      updated.set('nature', 'Chemin');
      source.removeFeature(deleted);
      await waitForDraftWrite();

      const { source: restarted } = createSource();

      expect(restarted.getPendingChangesCount()).toBe(3);
      expect(restarted.getSaveActions()).toEqual(source.getSaveActions());
      expect(restarted.deletedFeatures.item(0).getId()).toBe('TRONROUT0002');
    });

    it('announces the number of pending changes of the restored draft', async () => {
      const cache = createCacheStorage();
      const { source } = createSource({ cache });
      source.addFeature(newRoad());
      await waitForDraftWrite();

      const { source: restarted } = createSource({ cache });
      const editChanges = recordEvents(restarted, 'editchange');
      await flushPromises();

      expect(editChanges[0].pendingChangesCount).toBe(1);
    });

    it('reads the draft saved before the cache namespace existed', async () => {
      const cache = createCacheStorage();
      const { source } = createSource({ cache });
      source.addFeature(newRoad());
      await waitForDraftWrite();

      const { source: namespaced } = createSource({ cache, cacheNamespace: 'communaute-5' });
      await flushPromises();

      expect(namespaced.getPendingChangesCount()).toBe(1);
    });

    it('prefers the draft of the namespace to the draft saved before the namespace existed', () => {
      localStorage.setItem(EDITION_FILE, JSON.stringify({ insert: [{ properties: {} }, { properties: {} }] }));
      localStorage.setItem('communaute-5-editions.txt', JSON.stringify({ insert: [{ properties: {} }] }));

      const { source } = createSource({ cacheNamespace: 'communaute-5' });

      expect(source.getPendingChangesCount()).toBe(1);
    });

    it('ignores the draft saved before the namespace when legacyCacheFallback is false', () => {
      localStorage.setItem(EDITION_FILE, JSON.stringify({ insert: [{ properties: {} }] }));

      const { source } = createSource({ cacheNamespace: 'communaute-5', legacyCacheFallback: false });

      expect(source.getPendingChangesCount()).toBe(0);
    });

    it('starts from an empty draft when the saved draft is not readable', () => {
      const consoleError = vi.spyOn(console, 'error').mockImplementation(() => {});
      localStorage.setItem(EDITION_FILE, '{not json');

      const { source } = createSource();

      expect(source.getPendingChangesCount()).toBe(0);
      expect(consoleError).toHaveBeenCalled();
    });

    it('starts from an empty draft when the cache storage cannot be read', async () => {
      const consoleError = vi.spyOn(console, 'error').mockImplementation(() => {});
      const cache = createCacheStorage();
      cache.getMetadata.mockRejectedValue(new Error('Unreadable cache'));

      const { source } = createSource({ cache });
      await flushPromises();

      expect(source.getPendingChangesCount()).toBe(0);
      expect(consoleError).toHaveBeenCalledWith('ERROR: _loadEditionCache', expect.any(Error));
    });

    it('skips a feature of the draft whose geometry is not readable, and keeps the others', () => {
      vi.spyOn(console, 'error').mockImplementation(() => {});
      localStorage.setItem(EDITION_FILE, JSON.stringify({
        insert: [{ properties: {}, geometry: 'NOT A GEOMETRY' }, { properties: {}, geometry: 'POINT(1 2)' }],
      }));

      const { source } = createSource();

      expect(source.getPendingChangesCount()).toBe(1);
    });
  });

  describe('submitChanges', () => {
    it('sends nothing and returns null when there is no change', async () => {
      const { source, client } = createSource();
      const saveEnds = recordEvents(source, 'saveend');

      const result = await source.submitChanges();

      expect(result).toBeNull();
      expect(client.addTransaction).not.toHaveBeenCalled();
      expect(saveEnds).toHaveLength(1);
      expect(saveEnds[0].status).toBeUndefined();
    });

    it('sends a creation with all its fields and its geometry, to the database of the table', async () => {
      const { source, client } = createSource();
      source.addFeature(newRoad());

      await source.submitChanges();

      expect(client.addTransaction).toHaveBeenCalledWith(3, {
        actions: [{
          state: 'Insert',
          table: 7,
          data: {
            nature: 'Chemin',
            cleabs: null,
            importance: null,
            gcms_fingerprint: null,
            geometrie: 'LINESTRING(100 100,150 150)',
          },
        }],
        comment: expect.stringContaining('troncon_de_route'),
      });
    });

    it('sends a modification with the identifier, the fingerprint and the changed fields only', async () => {
      const { source, client } = createSource();
      const road = serverRoad();
      addServerFeatures(source, [road]);
      road.set('nature', 'Chemin');

      await source.submitChanges();

      expect(sentActions(client)).toEqual([{
        state: 'Update',
        table: 7,
        data: { cleabs: 'TRONROUT0001', nature: 'Chemin', gcms_fingerprint: 'fp-1' },
      }]);
    });

    it('sends the new geometry of a feature whose geometry changed', async () => {
      const { source, client } = createSource();
      const road = serverRoad();
      addServerFeatures(source, [road]);

      (road.getGeometry() as LineString).setCoordinates([[100, 100], [160, 160]]);
      await source.submitChanges();

      expect(sentActions(client)[0].data).toEqual({
        cleabs: 'TRONROUT0001',
        gcms_fingerprint: 'fp-1',
        geometrie: 'LINESTRING(100 100,160 160)',
      });
    });

    it('sends a deletion with the identifier and the fingerprint', async () => {
      const { source, client } = createSource();
      const road = serverRoad();
      addServerFeatures(source, [road]);

      source.removeFeature(road);
      await source.submitChanges();

      expect(sentActions(client)).toEqual([{
        state: 'Delete',
        table: 7,
        data: { cleabs: 'TRONROUT0001', gcms_fingerprint: 'fp-1' },
      }]);
    });

    it('takes the identifier of a feature from its OpenLayers id when it has no identifier field', async () => {
      const { source, client } = createSource();
      const road = serverRoad({ cleabs: undefined });
      road.setId('TRONROUT0009');
      addServerFeatures(source, [road]);

      source.removeFeature(road);
      await source.submitChanges();

      expect(sentActions(client)[0].data.cleabs).toBe('TRONROUT0009');
    });

    it('sends the geometry in the projection of the table', async () => {
      const { source, client } = createSource({ table: tableInProjection('EPSG:2154') });
      source.addFeature(newRoad());

      await source.submitChanges();

      const [first, second] = readWKT(sentActions(client)[0].data.geometrie);
      const expectedFirst = transform([100, 100], 'EPSG:3857', 'EPSG:2154');
      const expectedSecond = transform([150, 150], 'EPSG:3857', 'EPSG:2154');
      expect(first[0]).toBeCloseTo(expectedFirst[0], 3);
      expect(first[1]).toBeCloseTo(expectedFirst[1], 3);
      expect(second[0]).toBeCloseTo(expectedSecond[0], 3);
      expect(second[1]).toBeCloseTo(expectedSecond[1], 3);
    });

    it('sends the creations, then the deletions, then the modifications', async () => {
      const { source, client } = createSource();
      const updated = serverRoad();
      const deleted = serverRoad({ cleabs: 'TRONROUT0002' });
      addServerFeatures(source, [updated, deleted]);
      updated.set('nature', 'Chemin');
      source.removeFeature(deleted);
      source.addFeature(newRoad());

      await source.submitChanges();

      expect(sentActions(client).map((action: any) => action.state)).toEqual(['Insert', 'Delete', 'Update']);
    });

    it('empties the draft and returns the accepted transactions', async () => {
      const { source, client } = createSource();
      const transaction = { id: 501, status: 'committed' };
      client.addTransaction.mockResolvedValueOnce({ data: transaction });
      const saveEnds = recordEvents(source, 'saveend');
      source.addFeature(newRoad());

      const result = await source.submitChanges();

      expect(result).toEqual([transaction]);
      expect(source.getPendingChangesCount()).toBe(0);
      expect(readDraft()).toEqual({ insert: [], update: [], delete: [] });
      expect(saveEnds).toHaveLength(1);
      expect(saveEnds[0].transactions).toEqual([transaction]);
    });

    it('announces the start of the sending', async () => {
      const { source } = createSource();
      const saveStarts = recordEvents(source, 'savestart');

      await source.submitChanges();

      expect(saveStarts).toHaveLength(1);
    });

    // 1.0.7: the API refuses a transaction of more than 40 actions.
    it('sends at most 40 actions per transaction', async () => {
      const { source, client } = createSource();
      source.addFeatures(newRoads(81));

      const result = await source.submitChanges();

      expect(client.addTransaction).toHaveBeenCalledTimes(3);
      expect(sentActions(client, 0)).toHaveLength(40);
      expect(sentActions(client, 1)).toHaveLength(40);
      expect(sentActions(client, 2)).toHaveLength(1);
      expect(result).toHaveLength(3);
    });

    // 1.0.7: a transaction in conflict no longer blocks the others.
    it('still sends the next transactions when one is in conflict, and keeps only the refused features in the draft', async () => {
      const { source, client } = createSource();
      const roads = newRoads(41);
      source.addFeatures(roads);
      await waitForDraftWrite();
      const conflict = { id: 'TRONROUT0001', message: 'Objet modifié par un autre utilisateur' };
      client.addTransaction.mockResolvedValueOnce({ data: { status: 'conflicting', conflicts: [conflict] } });

      await expect(source.submitChanges()).rejects.toEqual({ status: 'conflicting', conflicts: [conflict] });

      expect(client.addTransaction).toHaveBeenCalledTimes(2);
      expect(source.insertedFeatures.getArray()).toEqual(roads.slice(0, 40));
      expect(readDraft().insert).toHaveLength(40);
    });

    // 1.0.7: the final error gathers the conflicts of all the transactions.
    it('throws the conflicts of every transaction together', async () => {
      const { source, client } = createSource();
      source.addFeatures(newRoads(80));
      client.addTransaction
        .mockResolvedValueOnce({ data: { status: 'conflicting', conflicts: [{ id: 'first' }] } })
        .mockResolvedValueOnce({ data: { status: 'conflicting', conflicts: [{ id: 'second' }] } });

      await expect(source.submitChanges()).rejects.toEqual({
        status: 'conflicting',
        conflicts: [{ id: 'first' }, { id: 'second' }],
      });
      expect(source.getPendingChangesCount()).toBe(80);
    });

    // 1.0.7: saveend was emitted twice when the sending failed on a conflict.
    it('announces the end of the sending once, with the error, when a transaction is in conflict', async () => {
      const { source, client } = createSource();
      source.addFeature(newRoad());
      client.addTransaction.mockResolvedValueOnce({ data: { status: 'conflicting', conflicts: [{ id: 'first' }] } });
      const saveEnds = recordEvents(source, 'saveend');

      await expect(source.submitChanges()).rejects.toMatchObject({ status: 'conflicting' });

      expect(saveEnds).toHaveLength(1);
      expect(saveEnds[0]).toMatchObject({
        status: 'error',
        error: { status: 'conflicting', conflicts: [{ id: 'first' }] },
      });
    });

    it('keeps the unsent features in the draft when the network fails after an accepted transaction', async () => {
      const { source, client } = createSource();
      const roads = newRoads(41);
      source.addFeatures(roads);
      await waitForDraftWrite();
      const error = new Error('Network Error');
      client.addTransaction
        .mockResolvedValueOnce({ data: { status: 'committed' } })
        .mockRejectedValueOnce(error);
      const saveEnds = recordEvents(source, 'saveend');

      await expect(source.submitChanges()).rejects.toBe(error);

      expect(source.insertedFeatures.getArray()).toEqual([roads[40]]);
      expect(readDraft().insert).toHaveLength(1);
      expect(saveEnds).toHaveLength(1);
      expect(saveEnds[0]).toMatchObject({ status: 'error', error });
    });

    it('refuses to send with a client that cannot send transactions', async () => {
      const client = { ...createCollabClient(), addTransaction: undefined };
      const source = new CollabVectorSource({ client: client as any, table: tableWith() });
      source.addFeature(newRoad());

      await expect(source.submitChanges()).rejects.toThrow('Collaborative client does not support addTransaction');
      expect(source.getPendingChangesCount()).toBe(1);
    });

    it('uploads the new documents first, and sends their identifiers', async () => {
      const { source, client } = createSource({ table: tableWithPhoto() });
      client.doRequest.mockResolvedValueOnce({ data: { id: 42 } });
      source.addFeature(newRoad({ photo: documentDraft({ file: PHOTO }) }));

      await source.submitChanges();

      expect(client.doRequest).toHaveBeenCalledWith(
        '/../../document/add',
        'post',
        { document: expect.any(Blob) },
        null,
        'multipart/form-data',
      );
      expect(sentActions(client)[0].data.photo).toBe('42');
    });

    it('sends the identifier of a kept document, null for a removed one, and other values as they are', async () => {
      const { source, client } = createSource({ table: tableWithPhoto() });
      source.addFeatures([
        newRoad({ photo: documentDraft({ documentId: '12' }) }),
        newRoad({ photo: documentDraft({ documentId: '13', removed: true }) }),
        newRoad({ photo: '14' }),
      ]);

      await source.submitChanges();

      expect(sentActions(client).map((action: any) => action.data.photo)).toEqual(['12', null, '14']);
      expect(client.doRequest).not.toHaveBeenCalled();
    });

    it('sends nothing when a document cannot be uploaded', async () => {
      const { source, client } = createSource({ table: tableWithPhoto() });
      client.doRequest.mockResolvedValueOnce({ data: {} });
      source.addFeature(newRoad({ photo: documentDraft({ file: PHOTO }) }));

      await expect(source.submitChanges()).rejects.toThrow('Document upload did not return a document id');

      expect(client.addTransaction).not.toHaveBeenCalled();
      expect(source.getPendingChangesCount()).toBe(1);
    });

    // 1.0.8: an unsent modification lost its changed fields after a restart, and only the identifier was sent.
    it('keeps the changed fields of a modification in the draft, so they are still sent after a restart', async () => {
      const cache = createCacheStorage();
      const { source } = createSource({ cache });
      const road = serverRoad();
      addServerFeatures(source, [road]);
      road.set('nature', 'Chemin');
      await waitForDraftWrite();

      const { source: restarted, client } = createSource({ cache });
      await flushPromises();
      await restarted.submitChanges();

      expect(sentActions(client)).toEqual([{
        state: 'Update',
        table: 7,
        data: { cleabs: 'TRONROUT0001', nature: 'Chemin', gcms_fingerprint: 'fp-1' },
      }]);
    });

    // 1.0.8: the drafts of version 1.0.7 and before do not say which fields changed, so everything editable is sent.
    it('sends the geometry and every editable field of a modification saved without its changed fields', async () => {
      localStorage.setItem(EDITION_FILE, JSON.stringify({
        insert: [],
        update: [{
          properties: {
            cleabs: 'TRONROUT0001',
            nature: 'Chemin',
            importance: 4,
            date_creation: '2020-01-01',
            source: 'BDTOPO',
            gcms_fingerprint: 'fp-1',
            gcms_date_modification: '2026-01-01',
          },
          geometry: 'LINESTRING(100 100,160 160)',
        }],
        delete: [],
      }));
      const { source, client } = createSource({
        table: tableWithColumns({
          date_creation: column('date_creation', { readOnly: true }),
          source: column('source', { editable: false }),
          gcms_date_modification: column('gcms_date_modification'),
        }),
      });

      await source.submitChanges();

      expect(sentActions(client)[0].data).toEqual({
        cleabs: 'TRONROUT0001',
        nature: 'Chemin',
        importance: 4,
        gcms_fingerprint: 'fp-1',
        geometrie: 'LINESTRING(100 100,160 160)',
      });
    });
  });

  describe('resetChanges', () => {
    it('forgets every local change and writes an empty draft', async () => {
      const preserved = new Collection<Feature>([serverRoad()]);
      const { source } = createSource({ preserved });
      const road = serverRoad({ cleabs: 'TRONROUT0002' });
      addServerFeatures(source, [road]);
      source.addFeature(newRoad());
      road.set('nature', 'Chemin');
      const editChanges = recordEvents(source, 'editchange');

      source.resetChanges();
      await waitForDraftWrite();

      expect(source.getPendingChangesCount()).toBe(0);
      expect(preserved.getLength()).toBe(0);
      expect(readDraft()).toEqual({ insert: [], update: [], delete: [] });
      expect(editChanges[editChanges.length - 1].pendingChangesCount).toBe(0);
    });
  });

  describe('reload', () => {
    it('empties the source without recording deletions, and asks for a new load', () => {
      const { source } = createSource({ tileZoom: 13, maxReload: 500 });
      addServerFeatures(source, [serverRoad()]);
      const reloads = recordEvents(source, 'reload');

      source.reload();

      expect(source.getFeatures()).toHaveLength(0);
      expect(source.getPendingChangesCount()).toBe(0);
      expect(reloads).toHaveLength(1);
      expect(reloads[0].maxreload).toBe(500);
    });
  });

  describe('loading', () => {
    it('requests the objects of the extent from the WFS of the table', async () => {
      const { source, client } = createSource();

      await loadExtent(source);

      expect(client.doRequest).toHaveBeenCalledWith(tableWith().wfs, 'get', null, {
        service: 'WFS',
        request: 'GetFeature',
        outputFormat: 'JSON',
        typeName: 'troncon_de_route',
        bbox: '100,100,200,200',
        filter: '{}',
        maxFeatures: 5000,
        version: '1.1.0',
      });
    });

    it('shows the objects sent by the server, with their fields, as unchanged features', async () => {
      const { source, client } = createSource();
      client.doRequest.mockResolvedValueOnce({ data: [roadItem()] });

      await loadExtent(source);

      const [road] = source.getFeatures();
      expect(road.getProperties()).toMatchObject({ cleabs: 'TRONROUT0001', nature: 'Route', gcms_fingerprint: 'fp-1' });
      expect(road.get('geometrie')).toBeUndefined();
      expect((road.getGeometry() as LineString).getCoordinates()).toEqual([[100, 100], [150, 150]]);
      expect(source.getPendingChangesCount()).toBe(0);
    });

    it.each([
      ['a list', [roadItem()]],
      ['a JSON text', JSON.stringify([roadItem()])],
      ['an object with data', { data: [roadItem()] }],
      ['an object with rows', { rows: [roadItem()] }],
      ['an object with items', { items: [roadItem()] }],
      ['an object with features', { features: [roadItem()] }],
    ])('reads the objects sent as %s', async (_name, payload) => {
      const { source, client } = createSource();
      client.doRequest.mockResolvedValueOnce({ data: payload });

      await loadExtent(source);

      expect(source.getFeatures().map((feature) => feature.get('cleabs'))).toEqual(['TRONROUT0001']);
    });

    it('reads a GeoJSON answer', async () => {
      const { source, client } = createSource();
      client.doRequest.mockResolvedValueOnce({
        data: {
          type: 'FeatureCollection',
          features: [{
            type: 'Feature',
            id: 'TRONROUT0001',
            geometry: { type: 'Point', coordinates: [120, 130] },
            properties: { nature: 'Route' },
          }],
        },
      });

      await loadExtent(source);

      const [road] = source.getFeatures();
      expect(road.getId()).toBe('TRONROUT0001');
      expect(road.get('nature')).toBe('Route');
      expect((road.getGeometry() as Point).getCoordinates()).toEqual([120, 130]);
    });

    it('reads a geometry sent as GeoJSON, and drops the Z coordinate of a WKT geometry', async () => {
      const { source, client } = createSource();
      client.doRequest.mockResolvedValueOnce({
        data: [
          roadItem({ cleabs: 'GEOJSON', geometrie: { type: 'Point', coordinates: [120, 130] } }),
          roadItem({ cleabs: 'WKT_Z', geometrie: 'LINESTRING(100 100 35,150 150 36)' }),
        ],
      });

      await loadExtent(source);

      const coordinatesById = Object.fromEntries(source.getFeatures().map((feature) => [
        feature.get('cleabs'),
        (feature.getGeometry() as Point | LineString).getCoordinates(),
      ]));
      expect(coordinatesById).toEqual({
        GEOJSON: [120, 130],
        WKT_Z: [[100, 100], [150, 150]],
      });
    });

    it('skips the objects without a readable geometry and shows the others', async () => {
      const { source, client } = createSource();
      client.doRequest.mockResolvedValueOnce({
        data: [
          roadItem({ cleabs: 'NO_GEOMETRY', geometrie: null }),
          roadItem({ cleabs: 'BAD_GEOMETRY', geometrie: 'NOT A GEOMETRY' }),
          roadItem({ cleabs: 'GOOD' }),
        ],
      });

      await loadExtent(source);

      expect(source.getFeatures().map((feature) => feature.get('cleabs'))).toEqual(['GOOD']);
    });

    it('shows nothing when the answer is not readable', async () => {
      const { source, client } = createSource();
      client.doRequest.mockResolvedValueOnce({ data: '{not json' });

      await loadExtent(source);

      expect(source.getFeatures()).toHaveLength(0);
    });

    it('announces the start and the end of each load', async () => {
      const { source } = createSource();
      const loadStarts = recordEvents(source, 'loadstart');
      const loadEnds = recordEvents(source, 'loadend');

      await loadExtent(source);

      expect(loadStarts.map((event) => event.remains)).toEqual([1]);
      expect(loadEnds.map((event) => event.remains)).toEqual([0]);
      expect(loadEnds[0].status).toBeUndefined();
    });

    it('announces the error of a failed load', async () => {
      const { source, client } = createSource();
      client.doRequest.mockRejectedValueOnce(new Error('Network Error'));
      const loadEnds = recordEvents(source, 'loadend');

      await loadExtent(source);

      expect(loadEnds).toHaveLength(1);
      expect(loadEnds[0]).toMatchObject({ status: 'error', error: 'Network Error', remains: 0 });
    });

    it('warns when the server sends as many objects as maxFeatures', async () => {
      const { source, client } = createSource({ maxFeatures: 2 });
      client.doRequest
        .mockResolvedValueOnce({ data: [roadItem({ cleabs: 'A' })] })
        .mockResolvedValueOnce({ data: [roadItem({ cleabs: 'A' }), roadItem({ cleabs: 'B' })] });
      const overloads = recordEvents(source, 'overload');

      await loadExtent(source);
      expect(overloads).toHaveLength(0);

      source.reload();
      await loadExtent(source);
      expect(overloads).toHaveLength(1);
      expect(client.doRequest.mock.calls[0][3]).toMatchObject({ maxFeatures: 2 });
    });

    it('shows the local version of an object modified in the draft instead of the server version', async () => {
      const { source, client } = createSource();
      client.doRequest.mockResolvedValue({ data: [roadItem()] });
      await loadExtent(source);
      const [road] = source.getFeatures();
      road.set('nature', 'Chemin');

      source.reload();
      await loadExtent(source);

      expect(source.getFeatures()).toEqual([road]);
      expect(road.get('nature')).toBe('Chemin');
    });

    it('does not show again an object deleted in the draft', async () => {
      const { source, client } = createSource();
      client.doRequest.mockResolvedValue({ data: [roadItem()] });
      await loadExtent(source);
      source.removeFeature(source.getFeatures()[0]);

      source.reload();
      await loadExtent(source);

      expect(source.getFeatures()).toHaveLength(0);
      expect(source.getPendingChangesCount()).toBe(1);
    });

    it('keeps showing the objects created in the draft', async () => {
      const { source } = createSource();
      const road = newRoad();
      source.addFeature(road);

      await loadExtent(source);

      expect(source.getFeatures()).toEqual([road]);
      expect(source.getPendingChangesCount()).toBe(1);
    });

    it('shows the preserved version of an object, like the object being edited', async () => {
      const edited = serverRoad({ nature: 'En cours de saisie' });
      const { source, client } = createSource({ preserved: new Collection<Feature>([edited]) });
      client.doRequest.mockResolvedValueOnce({ data: [roadItem()] });

      await loadExtent(source);

      expect(source.getFeatures()).toEqual([edited]);
    });

    it('shows the differential version of an object, unless it is destroyed', async () => {
      const { source, client } = createSource();
      const differential = serverRoad({ nature: 'Différentiel' });
      const destroyed = serverRoad({ cleabs: 'TRONROUT0002', detruit: true });
      source.differentialFeatures.extend([differential, destroyed]);
      client.doRequest.mockResolvedValueOnce({
        data: [roadItem(), roadItem({ cleabs: 'TRONROUT0002' })],
      });

      await loadExtent(source);

      expect(source.getFeatures()).toEqual([differential]);
    });

    it('does not show twice an object without identifier sent by two tiles', async () => {
      const { source, client } = createSource({ tileZoom: 13 });
      client.doRequest.mockResolvedValue({ data: [roadItem({ cleabs: undefined })] });

      await loadExtent(source, [100, 100, 200, 200]);
      await loadExtent(source, [5000, 100, 5100, 200]);

      expect(source.getFeatures()).toHaveLength(1);
    });

    it('does not show twice an object sent by two tiles', async () => {
      const { source, client } = createSource({ tileZoom: 13 });
      client.doRequest.mockResolvedValue({ data: [roadItem()] });

      await loadExtent(source, [100, 100, 200, 200]);
      await loadExtent(source, [5000, 100, 5100, 200]);

      expect(client.doRequest).toHaveBeenCalledTimes(2);
      expect(source.getFeatures()).toHaveLength(1);
    });

    // A creation of the draft was added again with each tile: OpenLayers refused it and the load of the tile failed.
    it('keeps loading the tiles of a tiled source that shows a creation of the draft', async () => {
      const { source, client } = createSource({ tileZoom: 13 });
      const created = newRoad();
      source.addFeature(created);
      client.doRequest
        .mockResolvedValueOnce({ data: [roadItem()] })
        .mockResolvedValueOnce({ data: [roadItem({ cleabs: 'TRONROUT0002' })] });
      const loadEnds = recordEvents(source, 'loadend');

      await loadExtent(source, [100, 100, 200, 200]);
      await loadExtent(source, [5000, 100, 5100, 200]);

      expect(loadEnds.filter((event) => event.status === 'error')).toEqual([]);
      expect(source.getFeatures().map((feature) => feature.get('cleabs'))).toEqual([null, 'TRONROUT0001', 'TRONROUT0002']);
    });
  });

  // 1.0.4: a failed tile is requested again at most three times, after 2 s, 4 s then 8 s.
  // The map asks the source for its extent at each render: the source only loads it again once the retry delay is over.
  describe('failed tile loads', () => {
    it('loads a failed tile again after 2 s, 4 s then 8 s, then leaves it until the next refresh', async () => {
      const { source, client } = createSource();
      client.doRequest.mockRejectedValue(new Error('Network Error'));

      await loadExtent(source);
      await vi.advanceTimersByTimeAsync(1999);
      await loadExtent(source);
      expect(client.doRequest).toHaveBeenCalledTimes(1);

      await vi.advanceTimersByTimeAsync(1);
      await loadExtent(source);
      expect(client.doRequest).toHaveBeenCalledTimes(2);

      await vi.advanceTimersByTimeAsync(4000);
      await loadExtent(source);
      expect(client.doRequest).toHaveBeenCalledTimes(3);

      await vi.advanceTimersByTimeAsync(8000);
      await loadExtent(source);
      expect(client.doRequest).toHaveBeenCalledTimes(4);

      await vi.advanceTimersByTimeAsync(60000);
      await loadExtent(source);
      expect(client.doRequest).toHaveBeenCalledTimes(4);

      source.refresh();
      await loadExtent(source);
      expect(client.doRequest).toHaveBeenCalledTimes(5);
    });

    it('cancels the planned retry when the source is refreshed', async () => {
      const { source, client } = createSource();
      client.doRequest.mockRejectedValueOnce(new Error('Network Error'));
      await loadExtent(source);

      source.refresh();
      await loadExtent(source);
      await vi.advanceTimersByTimeAsync(60000);
      await loadExtent(source);

      expect(client.doRequest).toHaveBeenCalledTimes(2);
    });

    it('does not retry a table without WFS address', async () => {
      const { source, client } = createSource({ table: tableWith({ wfs: '' }) });
      const loadEnds = recordEvents(source, 'loadend');

      await loadExtent(source);
      await vi.advanceTimersByTimeAsync(60000);
      await loadExtent(source);

      expect(loadEnds).toHaveLength(1);
      expect(loadEnds[0]).toMatchObject({ status: 'error', error: 'Table WFS URL is missing' });
      expect(client.doRequest).not.toHaveBeenCalled();
    });

    it('does not retry a table whose projection is unknown', async () => {
      vi.spyOn(console, 'error').mockImplementation(() => {});
      const { source, client } = createSource({ table: tableInProjection('EPSG:9999') });
      const loadEnds = recordEvents(source, 'loadend');

      await loadExtent(source);
      await vi.advanceTimersByTimeAsync(60000);
      await loadExtent(source);

      expect(loadEnds).toHaveLength(1);
      expect(loadEnds[0]).toMatchObject({ status: 'error', error: 'Projection inconnue' });
      expect(client.doRequest).not.toHaveBeenCalled();
    });
  });

  describe('offline cache', () => {
    it('reads the objects from the cache when offline, without requesting the server', async () => {
      const cache = createCacheStorage();
      cache.features.set('communaute-5', [serverRoad()]);
      const { source, client } = createSource({ cache, cacheNamespace: 'communaute-5', online: false });

      await loadExtent(source);

      expect(source.getFeatures().map((feature) => feature.get('cleabs'))).toEqual(['TRONROUT0001']);
      expect(client.doRequest).not.toHaveBeenCalled();
      expect(cache.saveFeatures).not.toHaveBeenCalled();
    });

    it('reads the cache saved before the namespace existed when the namespace has nothing', async () => {
      const cache = createCacheStorage();
      cache.features.set('bduni:troncon_de_route', [serverRoad()]);
      const { source } = createSource({ cache, cacheNamespace: 'communaute-5', online: false });

      await loadExtent(source);

      expect(source.getFeatures()).toHaveLength(1);
    });

    it('does not read the cache saved before the namespace when legacyCacheFallback is false', async () => {
      const cache = createCacheStorage();
      cache.features.set('bduni:troncon_de_route', [serverRoad()]);
      const { source } = createSource({
        cache,
        cacheNamespace: 'communaute-5',
        online: false,
        legacyCacheFallback: false,
      });

      await loadExtent(source);

      expect(source.getFeatures()).toHaveLength(0);
    });

    it('reads the cache first when online with useCacheWhenOnline, and the server when the cache is empty', async () => {
      const cache = createCacheStorage();
      cache.features.set('communaute-5', [serverRoad()]);
      const { source, client } = createSource({ cache, cacheNamespace: 'communaute-5', useCacheWhenOnline: true });
      const { source: emptyCacheSource, client: emptyCacheClient } = createSource({
        cache: createCacheStorage(),
        cacheNamespace: 'communaute-5',
        useCacheWhenOnline: true,
      });

      await loadExtent(source);
      await loadExtent(emptyCacheSource);

      expect(client.doRequest).not.toHaveBeenCalled();
      expect(emptyCacheClient.doRequest).toHaveBeenCalledTimes(1);
    });

    it('requests the server when the cache cannot be read', async () => {
      const cache = createCacheStorage();
      cache.loadFeatures.mockRejectedValue(new Error('Unreadable cache'));
      const { source, client } = createSource({ cache, cacheNamespace: 'communaute-5', useCacheWhenOnline: true });
      client.doRequest.mockResolvedValueOnce({ data: [roadItem()] });

      await loadExtent(source);

      expect(source.getFeatures()).toHaveLength(1);
    });

    it('saves the objects loaded from the server in the cache, under the key of the tile', async () => {
      const cache = createCacheStorage();
      const { source, client } = createSource({ cache, cacheNamespace: 'communaute-5', tileZoom: 13 });
      client.doRequest.mockResolvedValueOnce({ data: [roadItem()] });

      await loadExtent(source);

      expect(cache.saveFeatures).toHaveBeenCalledWith('communaute-5:13-4096-4095', source.getFeatures());
    });

    it('still shows the objects when the cache cannot save them', async () => {
      const cache = createCacheStorage();
      cache.saveFeatures.mockRejectedValue(new Error('Disk full'));
      const { source, client } = createSource({ cache });
      client.doRequest.mockResolvedValueOnce({ data: [roadItem()] });

      await loadExtent(source);

      expect(source.getFeatures()).toHaveLength(1);
    });
  });

  describe('getOfflineCacheKeys', () => {
    it('uses the namespace, or the database and the table without a namespace', () => {
      const { source } = createSource({ cacheNamespace: 'communaute-5' });
      const { source: sourceWithoutNamespace } = createSource();

      expect(source.getOfflineCacheKeys(EXTENT, 1)).toEqual(['communaute-5']);
      expect(sourceWithoutNamespace.getOfflineCacheKeys(EXTENT, 1)).toEqual(['bduni:troncon_de_route']);
    });

    it('starts with the key of the tile for a tiled source', () => {
      const { source } = createSource({ cacheNamespace: 'communaute-5', tileZoom: 13 });

      expect(source.getOfflineCacheKeys(EXTENT, 1)).toEqual(['communaute-5:13-4096-4095', 'communaute-5']);
    });
  });

  describe('getCacheNamespace', () => {
    it('cleans the namespace into a valid file name', () => {
      const { source } = createSource({ cacheNamespace: ' communaute/5 ' });

      expect(source.getCacheNamespace()).toBe('communaute_5');
    });

    it('uses the database and the table without a namespace', () => {
      const { source } = createSource({ cacheNamespace: '  ' });

      expect(source.getCacheNamespace()).toBe('bduni:troncon_de_route');
    });
  });

  describe('getWFSParams', () => {
    it('gives the extent in the projection of the table', () => {
      const { source } = createSource({ table: tableInProjection('EPSG:2154') });
      const extent = [261000, 6249000, 262000, 6250000];

      const params = source.getWFSParams(extent, 'EPSG:3857');

      expect(params.bbox).toBe(transformExtent(extent, 'EPSG:3857', 'EPSG:2154').join(','));
    });

    it('takes the filter, the output format and the maximum number of objects from the options', () => {
      const { source } = createSource({ filter: { nature: 'Route' }, outputFormat: 'CSV', maxFeatures: 300 });

      expect(source.getWFSParams(EXTENT, 'EPSG:3857')).toMatchObject({
        filter: '{"nature":"Route"}',
        outputFormat: 'CSV',
        maxFeatures: 300,
      });
    });

    it.each(['detruit', 'gcms_detruit'])('leaves out the destroyed objects of a table with a %s column', (columnName) => {
      const { source } = createSource({ table: tableWithColumns({ [columnName]: column(columnName, { type: 'boolean' }) }) });

      expect(source.getWFSParams(EXTENT, 'EPSG:3857').filter).toBe(`{"${columnName}":false}`);
    });
  });

  describe('createFeatureFromGeom', () => {
    it('reads a WKT geometry and a GeoJSON geometry', () => {
      const { source } = createSource();

      const fromWKT = source.createFeatureFromGeom('POINT(120 130)', 'EPSG:3857');
      const fromGeoJSON = source.createFeatureFromGeom({ type: 'Point', coordinates: [120, 130] }, 'EPSG:3857');

      expect((fromWKT!.getGeometry() as Point).getCoordinates()).toEqual([120, 130]);
      expect((fromGeoJSON!.getGeometry() as Point).getCoordinates()).toEqual([120, 130]);
    });

    it.each([
      ['a point', 'POINT(120 130 35)', [120, 130]],
      ['a line with decimal and negative numbers', 'LINESTRING(-100.5 100.25 35.5, 150 -150 -2)', [[-100.5, 100.25], [150, -150]]],
      ['a polygon with a hole', 'POLYGON((0 0 1,40 0 1,40 40 1,0 0 1),(10 10 2,20 10 2,20 20 2,10 10 2))', [
        [[0, 0], [40, 0], [40, 40], [0, 0]],
        [[10, 10], [20, 10], [20, 20], [10, 10]],
      ]],
      ['a multipolygon', 'MULTIPOLYGON(((0 0 1,40 0 1,40 40 1,0 0 1)),((50 50 3,60 50 3,60 60 3,50 50 3)))', [
        [[[0, 0], [40, 0], [40, 40], [0, 0]]],
        [[[50, 50], [60, 50], [60, 60], [50, 50]]],
      ]],
      ['a geometry that has no Z', 'LINESTRING(100 100,150 150)', [[100, 100], [150, 150]]],
    ])('keeps only the x and the y of %s in WKT', (_name, wkt, coordinates) => {
      const { source } = createSource();

      const geometry = source.createFeatureFromGeom(wkt, 'EPSG:3857')!.getGeometry() as SimpleGeometry;

      expect(geometry.getLayout()).toBe('XY');
      expect(geometry.getCoordinates()).toEqual(coordinates);
    });

    it.each([
      ['nothing', null],
      ['a text that is not WKT', 'NOT A GEOMETRY'],
      ['an object that is not GeoJSON', { type: 'Nothing' }],
      ['a number', 42],
    ])('returns null for %s', (_name, geometry) => {
      const { source } = createSource();

      expect(source.createFeatureFromGeom(geometry, 'EPSG:3857')).toBeNull();
    });
  });
});
