import type Feature from 'ol/Feature';

import type { ICacheStorage } from '@/abstracts/ICacheStorage';
import type { CacheMetadata, VectorCacheMetadata } from '@/cache/types';

/**
 * In-memory `ICacheStorage`, in place of the Capacitor storage of the application.
 * Like the storage of the application, the `list*` methods return the entries whose key starts with the prefix.
 * The maps are public so that a test can fill the storage or read it directly.
 */
export class MemoryCacheStorage implements ICacheStorage {
  readonly tiles = new Map<string, Blob>();
  readonly metadata = new Map<string, CacheMetadata | VectorCacheMetadata>();
  readonly features = new Map<string, Feature[]>();
  freeSpace = 1_000_000;

  async saveTile(key: string, data: Blob): Promise<void> {
    this.tiles.set(key, data);
  }

  async getTile(key: string): Promise<Blob | null> {
    return this.tiles.get(key) ?? null;
  }

  async deleteTile(key: string): Promise<void> {
    this.tiles.delete(key);
  }

  async listTiles(prefix: string): Promise<string[]> {
    return [...this.tiles.keys()].filter((key) => key.startsWith(prefix));
  }

  async saveMetadata(key: string, data: VectorCacheMetadata | CacheMetadata): Promise<void> {
    this.metadata.set(key, data);
  }

  async getMetadata(key: string): Promise<CacheMetadata | null> {
    return this.metadata.get(key) ?? null;
  }

  async deleteMetadata(key: string): Promise<void> {
    this.metadata.delete(key);
  }

  async listMetadata(prefix: string): Promise<CacheMetadata[]> {
    return [...this.metadata.entries()]
      .filter(([key]) => key.startsWith(prefix))
      .map(([, value]) => value);
  }

  async saveFeatures(layerId: string, features: Feature[]): Promise<void> {
    this.features.set(layerId, features);
  }

  async loadFeatures(layerId: string): Promise<Feature[]> {
    return this.features.get(layerId) ?? [];
  }

  async deleteFeatures(layerId: string): Promise<void> {
    this.features.delete(layerId);
  }

  async clear(): Promise<void> {
    this.tiles.clear();
    this.metadata.clear();
    this.features.clear();
  }

  async getUsedSpace(): Promise<number> {
    let used = 0;
    for (const tile of this.tiles.values()) {
      used += tile.size;
    }
    return used;
  }

  async getFreeSpace(): Promise<number> {
    return this.freeSpace;
  }
}
