import { vi } from 'vitest';
import type { ApiClient } from 'collaboratif-client-api';

import type { Table, TableColumn } from '@/collaborative/types';

/**
 * Creates a fake of the collaborative API client, with the methods the collaborative layers call.
 * Each method is a `vi.fn()`: a test changes its answer with `mockResolvedValueOnce` or `mockRejectedValueOnce`.
 */
export function createCollabClient() {
  return {
    // Used for the WFS GetFeature requests and for the document uploads.
    doRequest: vi.fn(async (
      _url: string,
      _method: string,
      _body?: unknown,
      _params?: Record<string, unknown> | null,
      _contentType?: string,
    ): Promise<{ data?: any }> => ({ data: [] })),
    addTransaction: vi.fn(async (
      _databaseId: number,
      _body: { actions: any[]; comment: string },
    ): Promise<{ data?: any }> => ({ data: { status: 'committed' } })),
    getBaseUrl: vi.fn(() => 'https://espacecollaboratif.ign.fr/gcms/api'),
  };
}

export type FakeCollabClient = ReturnType<typeof createCollabClient>;

/** Gives the fake client the type of the real one, for the constructors that expect it. */
export function asApiClient(client: FakeCollabClient): ApiClient {
  return client as unknown as ApiClient;
}

/** Creates a column of a table, a text column unless `values` says otherwise. */
export function column(name: string, values: Partial<TableColumn> = {}): TableColumn {
  return { name, type: 'string', ...values };
}

/**
 * Creates the table of the road sections of the BDUni, as the API describes it.
 * Its geometry is in Web Mercator, like the map, so the WKT sent to the API shows the coordinates of the test.
 * `values` replaces any field of the table.
 */
export function tableWith(values: Partial<Table> = {}): Table {
  return {
    id: 7,
    database: 'bduni',
    databaseId: 3,
    name: 'troncon_de_route',
    title: 'Tronçons de route',
    idName: 'cleabs',
    geometryName: 'geometrie',
    wfs: 'https://espacecollaboratif.ign.fr/gcms/database/bduni/feature-type/troncon_de_route/wfs',
    columns: {
      cleabs: column('cleabs'),
      geometrie: column('geometrie', { type: 'geometry', crs: 'EPSG:3857' }),
      nature: column('nature'),
      importance: column('importance', { type: 'number' }),
      gcms_fingerprint: column('gcms_fingerprint'),
    },
    ...values,
  };
}
