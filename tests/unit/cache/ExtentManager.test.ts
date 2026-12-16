import { describe, expect, it } from 'vitest';
import type { Extent } from 'ol/extent';
import { createEmpty } from 'ol/extent';

import ExtentManager from '@/cache/ExtentManager';
import { MemoryCacheStorage } from '../../helpers/memoryCacheStorage';

function createManager() {
  const storage = new MemoryCacheStorage();
  const manager = new ExtentManager(storage);
  return { manager, storage };
}

const PARIS: Extent = [250000, 6240000, 270000, 6260000];
const LYON: Extent = [530000, 5730000, 550000, 5750000];
const BREST: Extent = [-510000, 6150000, -490000, 6170000];

describe('ExtentManager', () => {
  describe('addExtent', () => {
    it('saves several extents under one name and returns the name', async () => {
      const { manager } = createManager();

      const name = await manager.addExtent('Villes', [PARIS, LYON]);

      expect(name).toBe('Villes');
      expect(await manager.get('Villes')).toEqual([PARIS, LYON]);
    });

    it('replaces the extents of an existing name', async () => {
      const { manager } = createManager();
      await manager.addExtent('Zone', [PARIS]);

      await manager.addExtent('Zone', [LYON]);

      expect(await manager.get('Zone')).toEqual([LYON]);
      expect(await manager.getNames()).toEqual(['Zone']);
    });

    it('stores the extents under the key extent:<name>', async () => {
      const { manager, storage } = createManager();

      await manager.addExtent('Paris', [PARIS]);

      expect(storage.metadata.get('extent:Paris')).toMatchObject({
        id: 'extent:Paris',
        name: 'Paris',
        extra: { extents: [PARIS] },
      });
    });

    it.each([
      ['an empty name', ''],
      ['a blank name', '   '],
    ])('names the area "Sans titre <count>" when given %s', async (_case, name) => {
      const { manager } = createManager();
      await manager.addExtent('Paris', [PARIS]);

      const savedName = await manager.addExtent(name, [LYON]);

      expect(savedName).toBe('Sans titre 1');
      expect(await manager.get('Sans titre 1')).toEqual([LYON]);
    });

    // After a deletion, the count gave back the name of an area still saved, and the new area replaced it.
    it('gives a name that no area uses yet', async () => {
      const { manager } = createManager();
      await manager.addExtent('', [PARIS]);
      await manager.addExtent('', [LYON]);
      await manager.deleteExtent('Sans titre 0');

      const savedName = await manager.addExtent('', [BREST]);

      expect(savedName).toBe('Sans titre 2');
      expect(await manager.get('Sans titre 1')).toEqual([LYON]);
      expect(await manager.get('Sans titre 2')).toEqual([BREST]);
    });
  });

  describe('appendExtent', () => {
    it('adds an extent after the extents of the area', async () => {
      const { manager } = createManager();
      await manager.addExtent('Villes', [PARIS, LYON]);

      await manager.appendExtent('Villes', BREST);

      expect(await manager.get('Villes')).toEqual([PARIS, LYON, BREST]);
    });

    it('creates the area when it does not exist yet', async () => {
      const { manager } = createManager();

      await manager.appendExtent('Bretagne', BREST);

      expect(await manager.get('Bretagne')).toEqual([BREST]);
    });
  });

  describe('get', () => {
    it('returns no extent for an unknown name', async () => {
      const { manager } = createManager();

      expect(await manager.get('Inconnue')).toEqual([]);
    });

    it('returns no extent when the saved area has none', async () => {
      const { manager, storage } = createManager();
      await storage.saveMetadata('extent:Vide', {
        id: 'extent:Vide',
        name: 'Vide',
        type: 'vector',
        created: new Date(),
        modified: new Date(),
        size: 0,
      });

      expect(await manager.get('Vide')).toEqual([]);
    });
  });

  describe('getExtent', () => {
    it('returns the same extents as get', async () => {
      const { manager } = createManager();
      await manager.addExtent('Villes', [PARIS, LYON]);

      expect(await manager.getExtent('Villes')).toEqual([PARIS, LYON]);
    });
  });

  describe('getNames', () => {
    it('lists the names of the saved areas only', async () => {
      const { manager, storage } = createManager();
      await manager.addExtent('Paris', [PARIS]);
      await manager.addExtent('Lyon', [LYON]);
      await storage.saveMetadata('raster:cache:1', {
        id: 'raster:cache:1',
        name: 'Carte',
        type: 'raster',
        created: new Date(),
        modified: new Date(),
        size: 0,
      });

      expect(await manager.getNames()).toEqual(['Paris', 'Lyon']);
    });
  });

  describe('getExtentNames', () => {
    it('maps each name to itself', async () => {
      const { manager } = createManager();
      await manager.addExtent('Paris', [PARIS]);
      await manager.addExtent('Lyon', [LYON]);

      expect(await manager.getExtentNames()).toEqual({ Paris: 'Paris', Lyon: 'Lyon' });
    });
  });

  describe('deleteExtent', () => {
    it('removes the area and keeps the others', async () => {
      const { manager } = createManager();
      await manager.addExtent('Paris', [PARIS]);
      await manager.addExtent('Lyon', [LYON]);

      await manager.deleteExtent('Paris');

      expect(await manager.get('Paris')).toEqual([]);
      expect(await manager.getNames()).toEqual(['Lyon']);
    });
  });

  describe('getAllInOneExtent', () => {
    it('returns the bounding box of the extents of one area', async () => {
      const { manager } = createManager();
      await manager.addExtent('Villes', [PARIS, LYON]);

      expect(await manager.getAllInOneExtent('Villes')).toEqual([250000, 5730000, 550000, 6260000]);
    });

    it('returns the bounding box of the extents of several areas', async () => {
      const { manager } = createManager();
      await manager.addExtent('Paris', [PARIS]);
      await manager.addExtent('Bretagne', [BREST]);

      expect(await manager.getAllInOneExtent(['Paris', 'Bretagne'])).toEqual([-510000, 6150000, 270000, 6260000]);
    });

    it('returns an empty extent for an unknown area', async () => {
      const { manager } = createManager();

      expect(await manager.getAllInOneExtent('Inconnue')).toEqual(createEmpty());
    });
  });

  describe('getAllExtents', () => {
    it('returns the extents of all the areas in one list', async () => {
      const { manager } = createManager();
      await manager.addExtent('Villes', [PARIS, LYON]);
      await manager.addExtent('Bretagne', [BREST]);

      expect(await manager.getAllExtents(['Villes', 'Bretagne', 'Inconnue'])).toEqual([PARIS, LYON, BREST]);
    });

    it('refuses names that are not a list', async () => {
      const { manager } = createManager();

      await expect(manager.getAllExtents('Villes' as unknown as string[])).rejects.toThrow('names parameter must be an array');
    });
  });
});
