import { describe, expect, it } from 'vitest';
import { containsCoordinate } from 'ol/extent';
import type { Extent } from 'ol/extent';
import { fromLonLat, get as getProjection, transform, transformExtent } from 'ol/proj';

import { ProjectionUtils } from '@/utils/ProjectionUtils';

// Points whose coordinates are known exactly from the definition of each projection:
// the origin of Lambert 93 (3°E, 46.5°N), and the crossing of the central meridian of each UTM zone with the equator.
const KNOWN_POINTS: [string, [number, number], [number, number]][] = [
  ['EPSG:2154', [3, 46.5], [700000, 6600000]],
  ['IGNF:LAMB93', [3, 46.5], [700000, 6600000]],
  ['EPSG:2975', [57, 0], [500000, 10000000]],
  ['EPSG:4467', [-57, 0], [500000, 0]],
  ['EPSG:4559', [-63, 0], [500000, 0]],
  ['EPSG:5490', [-63, 0], [500000, 0]],
  ['EPSG:2972', [-51, 0], [500000, 0]],
  ['EPSG:4471', [45, 0], [500000, 10000000]],
];

function expectCloseTo(actual: number[], expected: number[]) {
  expect(actual).toHaveLength(expected.length);
  expected.forEach((value, index) => expect(actual[index]).toBeCloseTo(value, 3));
}

describe('ProjectionUtils', () => {
  describe('constructor', () => {
    it.each([...KNOWN_POINTS.map(([code]) => code), 'EPSG:27572'])('makes %s known to OpenLayers', (code) => {
      new ProjectionUtils();

      expect(getProjection(code)).not.toBeNull();
    });

    it('lets OpenLayers transform coordinates to Lambert 93', () => {
      new ProjectionUtils();

      expectCloseTo(transform([3, 46.5], 'EPSG:4326', 'EPSG:2154'), [700000, 6600000]);
    });
  });

  describe('transformCoordinates', () => {
    it.each(KNOWN_POINTS)('transforms WGS84 coordinates to %s', (code, lonLat, expected) => {
      const utils = new ProjectionUtils();

      expectCloseTo(utils.transformCoordinates(lonLat, 'EPSG:4326', code), expected);
    });

    it('gives back the starting coordinates when transformed there and back', () => {
      const utils = new ProjectionUtils();

      const lambert93 = utils.transformCoordinates([2.35, 48.85], 'EPSG:4326', 'EPSG:2154');
      const lonLat = utils.transformCoordinates(lambert93, 'EPSG:2154', 'EPSG:4326');

      expect(lonLat[0]).toBeCloseTo(2.35, 9);
      expect(lonLat[1]).toBeCloseTo(48.85, 9);
    });

    it('transforms WGS84 coordinates to Web Mercator as OpenLayers does', () => {
      const utils = new ProjectionUtils();

      expectCloseTo(utils.transformCoordinates([2.35, 48.85], 'EPSG:4326', 'EPSG:3857'), fromLonLat([2.35, 48.85]));
    });
  });

  describe('transformExtent', () => {
    it('transforms a WGS84 extent to Web Mercator as OpenLayers does', () => {
      const utils = new ProjectionUtils();
      const extent: Extent = [2.2, 48.8, 2.5, 48.9];

      expectCloseTo(utils.transformExtent(extent, 'EPSG:4326', 'EPSG:3857'), transformExtent(extent, 'EPSG:4326', 'EPSG:3857'));
    });

    it('returns an extent that holds the four corners once transformed', () => {
      const utils = new ProjectionUtils();
      const [minX, minY, maxX, maxY]: Extent = [-1, 43, 7, 49];

      const extent = utils.transformExtent([minX, minY, maxX, maxY], 'EPSG:4326', 'EPSG:2154');

      const corners: [number, number][] = [[minX, minY], [maxX, minY], [minX, maxY], [maxX, maxY]];
      for (const corner of corners) {
        expect(containsCoordinate(extent, utils.transformCoordinates(corner, 'EPSG:4326', 'EPSG:2154'))).toBe(true);
      }
      expect(extent[0]).toBeLessThan(extent[2]);
      expect(extent[1]).toBeLessThan(extent[3]);
    });
  });

  describe('registerCustomProjection', () => {
    it('defines a projection that the transforms can then use', () => {
      const utils = new ProjectionUtils();

      // proj4 already knows the EPSG codes of the UTM zones: this IGNF code of UTM zone 31 is new to it.
      utils.registerCustomProjection('IGNF:UTM31W84G', '+proj=utm +zone=31 +datum=WGS84 +units=m +no_defs');

      expectCloseTo(utils.transformCoordinates([3, 0], 'EPSG:4326', 'IGNF:UTM31W84G'), [500000, 0]);
    });

    it('keeps the definition of a code already defined', () => {
      const utils = new ProjectionUtils();

      utils.registerCustomProjection('EPSG:2154', '+proj=utm +zone=31 +datum=WGS84 +units=m +no_defs');

      expectCloseTo(utils.transformCoordinates([3, 46.5], 'EPSG:4326', 'EPSG:2154'), [700000, 6600000]);
    });
  });
});
