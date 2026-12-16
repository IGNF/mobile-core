import { describe, expect, it } from 'vitest';

import PathUtils from '@/utils/PathUtils';

describe('PathUtils', () => {
  describe('sanitizeFileName', () => {
    it('keeps a valid file name as it is', () => {
      expect(new PathUtils().sanitizeFileName('troncon_de_route-2024.json')).toBe('troncon_de_route-2024.json');
    });

    it('replaces each character forbidden in a file name with _', () => {
      expect(new PathUtils().sanitizeFileName('a/b?c<d>e\\f:g*h|i"j')).toBe('a_b_c_d_e_f_g_h_i_j');
    });

    it('replaces the control characters with _', () => {
      expect(new PathUtils().sanitizeFileName('a\u0000b\u001fc\u0085d')).toBe('a_b_c_d');
    });

    it.each(['.', '..', '...'])('replaces the name "%s" with _', (filename) => {
      expect(new PathUtils().sanitizeFileName(filename)).toBe('_');
    });

    it.each(['con', 'PRN', 'aux.txt', 'nul', 'COM1', 'lpt9.json'])('replaces the name "%s", reserved by Windows, with _', (filename) => {
      expect(new PathUtils().sanitizeFileName(filename)).toBe('_');
    });

    it('keeps a name that only starts like a name reserved by Windows', () => {
      expect(new PathUtils().sanitizeFileName('console.log')).toBe('console.log');
    });

    it('replaces the dots and the spaces at the end of the name with one _', () => {
      expect(new PathUtils().sanitizeFileName('export. .')).toBe('export_');
    });

    it('keeps the dots and the spaces inside the name', () => {
      expect(new PathUtils().sanitizeFileName('mon export. v2.json')).toBe('mon export. v2.json');
    });

    it('replaces a name made only of spaces with _', () => {
      expect(new PathUtils().sanitizeFileName('   ')).toBe('_');
    });

    it('returns _ for an empty name', () => {
      expect(new PathUtils().sanitizeFileName('')).toBe('_');
    });
  });

  describe('getEscapedDomainFromURL', () => {
    it.each([
      ['https://example.com/path/file.html', 'example_com'],
      ['https://data.geopf.fr/wfs/ows?SERVICE=WFS&REQUEST=GetCapabilities', 'data_geopf_fr'],
      ['https://espacecollaboratif.ign.fr/gcms/wfs/bduni', 'espacecollaboratif_ign_fr'],
      ['http://wxs.ign.fr/geoportail/wmts#layer-1', 'wxs_ign_fr'],
      ['ftp://files.example.com/data/export.zip', 'files_example_com'],
    ])('returns the domain of %s with _ in place of the dots', (url, domain) => {
      expect(new PathUtils().getEscapedDomainFromURL(url)).toBe(domain);
    });

    // The whole URL came back, with its ':' and '/', and became the name of a cache folder.
    it.each([
      ['http://localhost:8080/geoserver/wfs', 'localhost'],
      ['https://example.com', 'example_com'],
      ['https://example.com/a', 'example_com'],
      ['https://data.geopf.fr?SERVICE=WFS', 'data_geopf_fr'],
      ['data.geopf.fr/wfs/ows', 'data_geopf_fr'],
    ])('returns the domain of %s, which the former expression did not find', (url, domain) => {
      expect(new PathUtils().getEscapedDomainFromURL(url)).toBe(domain);
    });

    it('returns a text without domain with _ in place of the dots', () => {
      expect(new PathUtils().getEscapedDomainFromURL(':8080.json')).toBe(':8080_json');
    });
  });
});
