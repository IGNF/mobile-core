import { describe, expect, it, vi } from 'vitest';
import type { ApiClient } from 'collaboratif-client-api';

import { UserManager } from '@/collaborative/UserManager';
import type { IUserStorage } from '@/abstracts/IUserStorage';
import type { Community, CommunityMember, User } from '@/collaborative/types';

const API_URL = 'https://api.example.test/gcms/api';

const BDUNI: Community = { id: 5, name: 'BDUni', offline_allowed: true, active: true };
const FORETS: Community = { id: 8, name: 'Forêts', offline_allowed: false };

const NATURE = { name: 'nature', type: 'string' };
const GEOMETRY = { name: 'geometrie', type: 'geometry' };

const WMTS_LAYER = { id: 1, title: 'Plan IGN' };
const GEOSERVICE_LAYER = { id: 2, title: 'Bâtiments', geoservice: { id: 30 } };
const TABLE_LAYER = { id: 3, title: 'Routes', table: 12, database: 7 };

// The extents of the databases, as the API gives them: metropolitan France (7) and Guadeloupe (9).
const DATABASE_EXTENTS: Record<number, string> = {
  7: '-5.2,41.3,9.6,51.1',
  9: '-61.9,15.8,-60.8,16.5',
};

/**
 * A fake API client for a user who is a member of the communities given, with the profiles given (same order).
 * getCommunities() and getCommunity(id) answer with these communities, getLayers() with the layers given.
 */
function createApiClient(
  communities: Community[] = [BDUNI, FORETS],
  profiles: string[] = ['admin', 'contributor'],
  layers: Record<string, unknown>[] = [],
) {
  const memberships: CommunityMember[] = communities.map((community, index) => ({
    id: 100 + community.id,
    community_id: community.id,
    community_name: community.name,
    profile: profiles[index],
  }));

  // Each call returns new objects, as the server does: the manager changes the objects it receives.
  return {
    // getLayersInfo() refuses to run without a username on the API client.
    username: 'jdupont' as string | null,
    getUser: vi.fn(async (): Promise<{ data: Partial<User> }> => ({
      data: { id: 42, username: 'jdupont', communities_member: memberships.map((member) => ({ ...member })) },
    })),
    getCommunities: vi.fn(async () => ({ data: communities.map((community) => ({ ...community })) })),
    getCommunity: vi.fn(async (id: number) => ({ data: communities.find((community) => community.id === id) })),
    getLayers: vi.fn(async (_communityId: number, _parameters: Record<string, unknown>) => ({
      data: layers.map((layer) => ({ ...layer })),
    })),
    getGeoservice: vi.fn(async (id: number) => ({
      data: { id, title: 'Bâtiments', type: 'WFS', url: 'https://data.example.test/wfs', layers: 'BDTOPO:batiment' },
    })),
    getTable: vi.fn(async (databaseId: number, id: number) => ({
      data: { id, database: databaseId, name: `table_${id}`, columns: { 0: NATURE, 1: GEOMETRY } },
    })),
    getDatabase: vi.fn(async (id: number, _parameters: Record<string, unknown>) => ({
      data: { id, extent: DATABASE_EXTENTS[id] },
    })),
    getBaseUrl: vi.fn(() => API_URL),
    setBaseUrl: vi.fn((_url: string) => true),
  };
}

function createStorage(): IUserStorage {
  return {
    saveUser: vi.fn(async () => {}),
    getUser: vi.fn(async () => null),
    clearUser: vi.fn(async () => {}),
    saveParam: vi.fn(async () => {}),
    getParam: vi.fn(async () => ({})),
    clearParam: vi.fn(async () => {}),
    saveCommunities: vi.fn(async () => {}),
    getCommunities: vi.fn(async () => []),
    setActiveCommunity: vi.fn(async () => {}),
    getActiveCommunity: vi.fn(async () => null),
    saveCredentials: vi.fn(async () => {}),
    getCredentials: vi.fn(async () => null),
    clearCredentials: vi.fn(async () => {}),
  };
}

function createManager(apiClient = createApiClient()) {
  const storage = createStorage();
  const manager = new UserManager({ apiClient: apiClient as unknown as ApiClient, storage });
  return { manager, apiClient, storage };
}

describe('UserManager', () => {
  describe('getUser', () => {
    it('returns the user with each of their communities and the profile they have in it', async () => {
      const { manager } = createManager();

      const user = await manager.getUser();

      expect(user).toMatchObject({ id: 42, username: 'jdupont' });
      expect(user.communities).toEqual([
        { ...BDUNI, profile: 'admin' },
        { ...FORETS, profile: 'contributor' },
      ]);
    });

    it('returns no community for a user who is a member of none', async () => {
      const { manager, apiClient } = createManager(createApiClient([], []));
      apiClient.getUser.mockResolvedValueOnce({ data: { id: 42, username: 'jdupont' } });

      const user = await manager.getUser();

      expect(user.communities).toEqual([]);
      expect(user.communities_member).toEqual([]);
    });
  });

  describe('getCommunities', () => {
    it('returns the communities of the user', async () => {
      const { manager } = createManager();

      const communities = await manager.getCommunities();

      expect(communities.map((community) => community.name)).toEqual(['BDUni', 'Forêts']);
    });
  });

  describe('getActiveCommunity', () => {
    it('returns the community marked as active', async () => {
      const { manager } = createManager();

      expect(await manager.getActiveCommunity()).toEqual({ ...BDUNI, profile: 'admin' });
    });

    it('returns null when no community is active', async () => {
      const { manager } = createManager(createApiClient([FORETS], ['contributor']));

      expect(await manager.getActiveCommunity()).toBeNull();
    });
  });

  describe('getGroupById', () => {
    it('returns the community of the user with this id', async () => {
      const { manager } = createManager();

      expect(await manager.getGroupById(8)).toEqual({ ...FORETS, profile: 'contributor' });
    });

    it('returns null when the user is not a member of the community', async () => {
      const { manager } = createManager();

      expect(await manager.getGroupById(99)).toBeNull();
    });
  });

  describe('getLayersInfo', () => {
    it('asks the API for the first 100 layers of the community', async () => {
      const { manager, apiClient } = createManager();

      await manager.getLayersInfo(5);

      expect(apiClient.getLayers).toHaveBeenCalledWith(5, { limit: 100 });
    });

    it('replaces the geoservice of a layer with the geoservice the API gives', async () => {
      const { manager, apiClient } = createManager(createApiClient([BDUNI], ['admin'], [GEOSERVICE_LAYER]));

      const [layer] = await manager.getLayersInfo(5);

      expect(apiClient.getGeoservice).toHaveBeenCalledWith(30);
      expect(layer).toEqual({
        id: 2,
        title: 'Bâtiments',
        geoservice: { id: 30, title: 'Bâtiments', type: 'WFS', url: 'https://data.example.test/wfs', layers: 'BDTOPO:batiment' },
      });
    });

    it('gives a table layer its table, with the columns keyed by name, and the extent of its database', async () => {
      const { manager, apiClient } = createManager(createApiClient([BDUNI], ['admin'], [TABLE_LAYER]));

      const [layer] = await manager.getLayersInfo(5);

      expect(apiClient.getTable).toHaveBeenCalledWith(7, 12);
      expect(apiClient.getDatabase).toHaveBeenCalledWith(7, { fields: 'extent,id' });
      expect(layer.table).toMatchObject({
        id: 12,
        databaseId: 7,
        name: 'table_12',
        columns: { nature: NATURE, geometrie: GEOMETRY },
      });
      expect(layer.extent).toEqual(['-5.2', '41.3', '9.6', '51.1']);
    });

    it('asks only once for the extent of a database used by several tables', async () => {
      const layers = [TABLE_LAYER, { ...TABLE_LAYER, id: 4, table: 13 }, { ...TABLE_LAYER, id: 5, table: 14, database: 9 }];
      const { manager, apiClient } = createManager(createApiClient([BDUNI], ['admin'], layers));

      const result = await manager.getLayersInfo(5);

      expect(apiClient.getDatabase).toHaveBeenCalledTimes(2);
      expect(result.map((layer) => layer.extent?.join(','))).toEqual([
        DATABASE_EXTENTS[7],
        DATABASE_EXTENTS[7],
        DATABASE_EXTENTS[9],
      ]);
    });

    it('leaves the layers without geoservice or table as the API gives them', async () => {
      const { manager, apiClient } = createManager(createApiClient([BDUNI], ['admin'], [WMTS_LAYER]));

      expect(await manager.getLayersInfo(5)).toEqual([WMTS_LAYER]);
      expect(apiClient.getGeoservice).not.toHaveBeenCalled();
      expect(apiClient.getTable).not.toHaveBeenCalled();
      expect(apiClient.getDatabase).not.toHaveBeenCalled();
    });

    it('refuses to load the layers when nobody is logged in', async () => {
      const { manager, apiClient } = createManager();
      apiClient.username = null;

      await expect(manager.getLayersInfo(5)).rejects.toThrow('Unauthorized');
      expect(apiClient.getLayers).not.toHaveBeenCalled();
    });
  });

  describe('setActiveCommunity', () => {
    it('saves the community as the active one with its offline right, and announces it with its layers', async () => {
      const { manager, storage } = createManager(createApiClient([BDUNI], ['admin'], [WMTS_LAYER]));
      const onChange = vi.fn();
      manager.on('community:change', onChange);

      await manager.setActiveCommunity(5);

      expect(storage.setActiveCommunity).toHaveBeenCalledWith(5);
      expect(storage.saveParam).toHaveBeenCalledWith({ offline: true });
      expect(onChange).toHaveBeenCalledWith({
        community: { ...BDUNI, profile: 'admin', layers: [WMTS_LAYER] },
      });
    });

    it('keeps the layers the API already gives with the community', async () => {
      const layers = [{ id: 1, title: 'Plan IGN' }];
      const { manager, apiClient } = createManager(createApiClient([{ ...BDUNI, layers }], ['admin']));
      const onChange = vi.fn();
      manager.on('community:change', onChange);

      await manager.setActiveCommunity(5);

      expect(apiClient.getLayers).not.toHaveBeenCalled();
      expect(onChange.mock.calls[0][0].community.layers).toEqual(layers);
    });

    it('announces and throws an error when the user is not a member of the community', async () => {
      const { manager, storage } = createManager();
      const onError = vi.fn();
      manager.on('user:error', onError);

      await expect(manager.setActiveCommunity(99)).rejects.toThrow('Community not found');

      expect(onError).toHaveBeenCalledWith({ error: expect.any(Error), code: 'SET_COMMUNITY_FAILED' });
      expect(storage.setActiveCommunity).not.toHaveBeenCalled();
    });
  });

  describe('on, once and off', () => {
    it('stops announcing to a handler removed with off', async () => {
      const { manager } = createManager();
      const onChange = vi.fn();
      manager.on('community:change', onChange);

      await manager.setActiveCommunity(5);
      manager.off('community:change', onChange);
      await manager.setActiveCommunity(5);

      expect(onChange).toHaveBeenCalledTimes(1);
    });

    it('announces only the first time to a handler added with once', async () => {
      const { manager } = createManager();
      const onChange = vi.fn();
      manager.once('community:change', onChange);

      await manager.setActiveCommunity(5);
      await manager.setActiveCommunity(8);

      expect(onChange).toHaveBeenCalledTimes(1);
      expect(onChange.mock.calls[0][0].community.id).toBe(5);
    });
  });

  describe('getServiceUrl', () => {
    it('returns the URL of the API', async () => {
      const { manager } = createManager();

      expect(await manager.getServiceUrl()).toBe(API_URL);
    });
  });

  describe('setServiceUrl', () => {
    it('gives the new URL to the API client', async () => {
      const { manager, apiClient } = createManager();

      await manager.setServiceUrl('https://other-api.example.test/gcms/api');

      expect(apiClient.setBaseUrl).toHaveBeenCalledWith('https://other-api.example.test/gcms/api');
    });

    it('leaves the API client as it is when the URL does not change', async () => {
      const { manager, apiClient } = createManager();

      await manager.setServiceUrl(API_URL);

      expect(apiClient.setBaseUrl).not.toHaveBeenCalled();
    });
  });
});
