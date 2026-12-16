import { describe, expect, it } from 'vitest';

import { normalizeTable, normalizeTableColumns } from '@/collaborative/normalize';

const NATURE = { name: 'nature', type: 'string', title: 'Nature' };
const GEOMETRY = { name: 'geometrie', type: 'geometry', crs: 'EPSG:2154' };

describe('normalizeTableColumns', () => {
  it('keys the columns by name when the API sends them indexed by position', () => {
    const columns = normalizeTableColumns({ 0: NATURE, 1: GEOMETRY });

    expect(columns).toEqual({ nature: NATURE, geometrie: GEOMETRY });
    expect(Array.isArray(columns)).toBe(false);
  });

  it('keys the columns by name when the API sends them as an array', () => {
    expect(normalizeTableColumns([NATURE, GEOMETRY])).toEqual({ nature: NATURE, geometrie: GEOMETRY });
  });

  it('skips the columns that have no name', () => {
    const columns = normalizeTableColumns([null, 'nature', { type: 'string' }, { name: '  ' }, NATURE]);

    expect(columns).toEqual({ nature: NATURE });
  });

  it('gives the type string to a column without type', () => {
    expect(normalizeTableColumns([{ name: 'comment' }])).toEqual({ comment: { name: 'comment', type: 'string' } });
  });

  it('reads the flags the API sends as text or as numbers', () => {
    const { nature } = normalizeTableColumns([{ ...NATURE, required: 'true', editable: 0, searchable: '1' }]);

    expect(nature.required).toBe(true);
    expect(nature.editable).toBe(false);
    expect(nature.searchable).toBe(true);
  });

  it('copies default_value of the API to defaultValue', () => {
    const { nature } = normalizeTableColumns([{ ...NATURE, default_value: 'Route' }]);

    expect(nature.defaultValue).toBe('Route');
  });

  it('keeps the defaultValue the column already has', () => {
    const { nature } = normalizeTableColumns([{ ...NATURE, defaultValue: 'Chemin', default_value: 'Route' }]);

    expect(nature.defaultValue).toBe('Chemin');
  });

  it.each([
    ['nothing', undefined],
    ['null', null],
    ['a text', 'nature'],
  ])('returns no column for %s', (_name, columns) => {
    expect(normalizeTableColumns(columns)).toEqual({});
  });
});

describe('normalizeTable', () => {
  it('reads the snake_case fields of the API', () => {
    const table = normalizeTable({
      id: '12',
      database_id: 7,
      database_name: 'bduni',
      table_name: 'troncon_de_route',
      wfs_url: 'https://api.example.test/wfs',
      geometry_name: 'geometrie',
      id_name: 'cleabs',
      min_zoom_level: '12',
      max_zoom_level: 18,
      read_only: 'false',
      tile_zoom_level: 14,
      doc_uri: 'https://api.example.test/documents',
      columns: { 0: NATURE, 1: GEOMETRY },
    });

    expect(table).toMatchObject({
      id: 12,
      database: 'bduni',
      databaseId: 7,
      name: 'troncon_de_route',
      title: 'troncon_de_route',
      wfs: 'https://api.example.test/wfs',
      geometryName: 'geometrie',
      idName: 'cleabs',
      minZoomLevel: 12,
      maxZoomLevel: 18,
      readOnly: false,
      tileZoomLevel: 14,
      docURI: 'https://api.example.test/documents',
      columns: { nature: NATURE, geometrie: GEOMETRY },
    });
  });

  it('changes nothing in a table already normalized', () => {
    const table = {
      id: 12,
      database: 'bduni',
      databaseId: 7,
      name: 'troncon_de_route',
      title: 'Tronçon de route',
      wfs: 'https://api.example.test/wfs',
      geometryName: 'geometrie',
      idName: 'cleabs',
      description: 'Les routes',
      projection: 'EPSG:2154',
      minZoomLevel: 12,
      maxZoomLevel: 18,
      searchable: true,
      editable: true,
      readOnly: false,
      tileZoomLevel: 14,
      docURI: 'https://api.example.test/documents',
      columns: { nature: NATURE },
    };

    expect(normalizeTable(table)).toEqual(table);
  });

  it('uses the id of the database as its name when the API gives only the id', () => {
    const table = normalizeTable({ id: 12, database: 7 });

    expect(table.database).toBe('7');
    expect(table.databaseId).toBe(7);
  });

  it('keeps the other fields of the API, like the style', () => {
    const style = { id: 3, name: 'Routes' };

    expect(normalizeTable({ id: 12, style }).style).toEqual(style);
  });

  it.each([
    ['nothing', undefined],
    ['an empty object', {}],
  ])('gives default values to a table read from %s', (_name, rawTable) => {
    expect(normalizeTable(rawTable)).toEqual({
      id: 0,
      database: '',
      databaseId: 0,
      name: '',
      title: '',
      wfs: '',
      geometryName: 'geometry',
      columns: {},
    });
  });
});
