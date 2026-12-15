import { afterEach, describe, expect, it, vi } from 'vitest';
import Feature from 'ol/Feature';
import Fill from 'ol/style/Fill';
import Style from 'ol/style/Style';

import { WFSLayer } from '@/layers/WFSLayer';
import type { WFSLayerOptions } from '@/layers/types';
import WFSSource from '@/sources/WFSSource';
import type { Geoservice } from '@/collaborative/types';
import { geoserviceWith, requestedHeaders, requestedUrl, stubFetch } from '../../helpers/wfs';

// FillPattern draws its pattern on a canvas, which Node does not have: a Fill that keeps its options stands in for it.
vi.mock('ol-ext/style/FillPattern', async () => {
  const { default: OlFill } = await import('ol/style/Fill');
  class FakeFillPattern extends OlFill {
    patternOptions: Record<string, unknown>;

    constructor(options: Record<string, unknown>) {
      super();
      this.patternOptions = options;
    }
  }
  return { default: FakeFillPattern };
});

// Resolution of the zoom level 0 of Web Mercator, the default projection of a view.
const ZOOM_0_RESOLUTION = 156543.03392804097;

const SYMBOLOGY = {
  couleur_trait: { title: 'symb@sColor' },
  epaisseur: { title: 'symb@sWidth' },
  tirets: { title: 'symb@sDash' },
  couleur_fond: { title: 'symb@fColor' },
  motif: { title: 'symb@fPattern' },
  angle_motif: { title: 'symb@pAngle' },
  etiquette: { title: 'symb@label' },
  couleur_etiquette: { title: 'symb@lColor' },
  contour_etiquette: { title: 'symb@lsColor' },
  taille_etiquette: { title: 'symb@lSize' },
};

/** A layer that creates its source at once, without asking the capabilities of the service. */
function createLayer(options: Partial<WFSLayerOptions> = {}, cache?: unknown) {
  return new WFSLayer({ geoservice: geoserviceWith({}), getCapabilities: false, ...options }, cache);
}

/** A layer that asks the capabilities of the service before creating its source. */
function createLayerWithCapabilities(options: Partial<WFSLayerOptions> = {}, cache?: unknown) {
  return createLayer({ getCapabilities: true, ...options }, cache);
}

function symbologyLayer() {
  return createLayer({ geoservice: geoserviceWith({ input_mask: { attributes: SYMBOLOGY } }) });
}

function styleOf(layer: WFSLayer, feature: Feature): Style {
  const styleFunction = layer.getStyle() as (feature: Feature) => Style[];
  return styleFunction(feature)[0];
}

function nextEvent(layer: WFSLayer, type: string): Promise<any> {
  return new Promise((resolve) => layer.addEventListener(type, resolve));
}

/** A fetch that waits until the request is aborted, like a service that does not answer. */
function neverAnswer(_url: URL, init?: RequestInit): Promise<Response> {
  return new Promise((_resolve, reject) => {
    init?.signal?.addEventListener('abort', () => {
      const abortError = new Error('The operation was aborted');
      abortError.name = 'AbortError';
      reject(abortError);
    });
  });
}

describe('WFSLayer', () => {
  afterEach(() => {
    vi.useRealTimers();
  });

  describe('constructor', () => {
    it('takes its name, title and description from the geoservice', () => {
      const layer = createLayer({ geoservice: geoserviceWith({ title: 'Communes', description: 'Limites communales' }) });

      expect(layer.get('name')).toBe('data_geopf_fr:BDTOPO_V3:commune');
      expect(layer.get('title')).toBe('Communes');
      expect(layer.get('description')).toBe('Limites communales');
    });

    it('takes the visibility and the opacity given', () => {
      const layer = createLayer({ visibility: false, opacity: 0.5 });

      expect(layer.getVisible()).toBe(false);
      expect(layer.getOpacity()).toBe(0.5);
    });

    it('creates its WFS source at once when the capabilities are not asked', () => {
      const fetchMock = stubFetch(() => new Response(''));

      const layer = createLayer();

      expect(layer.getSource()).toBeInstanceOf(WFSSource);
      expect(layer.getSource()!.get('typename')).toBe('BDTOPO_V3:commune');
      expect(fetchMock).not.toHaveBeenCalled();
    });

    it('keeps the username as its authentication', () => {
      const layer = createLayer({ username: 'jean', password: 'secret' });

      expect(layer.get('authentication')).toBe('jean');
    });

    it('stays without source when the service URL is empty', () => {
      vi.spyOn(console, 'error').mockImplementation(() => {});

      const layer = createLayer({ geoservice: geoserviceWith({ url: '' }) });

      expect(layer.getSource()).toBeNull();
      expect(layer.getTable()).toBeUndefined();
    });

    it('announces that the layer is ready 100 ms after its source is created', () => {
      vi.useFakeTimers();
      const layer = createLayer();
      const onReady = vi.fn();
      layer.addEventListener('ready', onReady);

      vi.advanceTimersByTime(99);
      expect(onReady).not.toHaveBeenCalled();
      vi.advanceTimersByTime(1);

      expect(onReady).toHaveBeenCalledWith(expect.objectContaining({ source: layer.getSource() }));
    });

    it('links each feature added to its source back to the layer', () => {
      const layer = createLayer();
      const feature = new Feature();

      layer.getSource()!.addFeature(feature);

      expect((feature as any)._layer).toBe(layer);
    });
  });

  describe('zoom limits', () => {
    it('shows the layer up to the maximum zoom of the service', () => {
      const layer = createLayer({ geoservice: geoserviceWith({ maxZoom: 18 }) });

      expect(layer.getMinResolution()).toBeCloseTo(ZOOM_0_RESOLUTION / 2 ** 18, 8);
    });

    it('shows the layer from the minimum zoom of the service', () => {
      const layer = createLayer({ geoservice: geoserviceWith({ minZoom: 10 }) });

      expect(layer.getMaxResolution()).toBeCloseTo(ZOOM_0_RESOLUTION / 2 ** 10, 8);
    });

    it('reads the zoom limits written as the API writes them', () => {
      const geoservice = { ...geoserviceWith({}), min_zoom: 10, max_zoom: 18 } as Geoservice;

      const layer = createLayer({ geoservice });

      expect(layer.getMaxResolution()).toBeCloseTo(ZOOM_0_RESOLUTION / 2 ** 10, 8);
      expect(layer.getMinResolution()).toBeCloseTo(ZOOM_0_RESOLUTION / 2 ** 18, 8);
    });

    it('takes a minimum zoom of 0 into account', () => {
      const layer = createLayer({ geoservice: geoserviceWith({ minZoom: 0 }) });

      expect(layer.getMaxResolution()).toBeCloseTo(ZOOM_0_RESOLUTION, 8);
    });

    it('keeps no maximum zoom from zoom 20 on', () => {
      const layer = createLayer({ geoservice: geoserviceWith({ maxZoom: 20 }) });

      expect(layer.getMinResolution()).toBe(0);
    });
  });

  describe('getTable', () => {
    it('returns the attributes of the input mask of the geoservice', () => {
      const layer = symbologyLayer();

      expect(layer.getTable()).toEqual({ attributes: SYMBOLOGY });
    });
  });

  describe('getCapabilities', () => {
    it('asks the capabilities of the service, then creates the source', async () => {
      const fetchMock = stubFetch(() => new Response('<wfs:WFS_Capabilities/>'));

      const layer = createLayerWithCapabilities();

      await vi.waitFor(() => expect(layer.getSource()).toBeInstanceOf(WFSSource));
      const url = requestedUrl(fetchMock);
      expect(url.searchParams.get('service')).toBe('WFS');
      expect(url.searchParams.get('request')).toBe('GetCapabilities');
      expect(requestedHeaders(fetchMock).Authorization).toBeUndefined();
    });

    it.each([
      ['the access token as a bearer token', { accessToken: 'abc' }, 'Bearer abc'],
      ['the access token with its type', { accessToken: 'abc', tokenType: 'Token' }, 'Token abc'],
      ['the username and the password as basic credentials', { username: 'jean', password: 'secret' }, `Basic ${btoa('jean:secret')}`],
    ])('sends %s', async (_name, credentials, authorization) => {
      const fetchMock = stubFetch(() => new Response('<wfs:WFS_Capabilities/>'));

      const layer = createLayerWithCapabilities(credentials);

      await vi.waitFor(() => expect(layer.getSource()).toBeInstanceOf(WFSSource));
      expect(requestedHeaders(fetchMock).Authorization).toBe(authorization);
    });

    it('creates the source anyway and announces the error when the capabilities fail', async () => {
      vi.spyOn(console, 'warn').mockImplementation(() => {});
      stubFetch(() => new Response('', { status: 404, statusText: 'Not Found' }));

      const layer = createLayerWithCapabilities();
      const error = await nextEvent(layer, 'error');

      expect(error).toMatchObject({ status: 404, statusText: 'Not Found', error: new Error('HTTP 404: Not Found') });
      expect(layer.getSource()).toBeInstanceOf(WFSSource);
    });

    it('announces a timeout when the service does not answer within 10 seconds', async () => {
      vi.useFakeTimers();
      vi.spyOn(console, 'warn').mockImplementation(() => {});
      stubFetch(neverAnswer);

      const layer = createLayerWithCapabilities();
      const error = nextEvent(layer, 'error');
      await vi.advanceTimersByTimeAsync(10000);

      await expect(error).resolves.toMatchObject({ status: 0, statusText: 'timeout' });
      expect(layer.getSource()).toBeInstanceOf(WFSSource);
    });

    it.each([401, 500])('asks for credentials when the service answers %i, then asks again with them', async (status) => {
      const fetchMock = stubFetch(() => new Response('<wfs:WFS_Capabilities/>'));
      fetchMock.mockResolvedValueOnce(new Response('', { status }));
      const authentication = vi.fn((_layer: unknown, callback: (login: string, pwd: string) => void) => {
        callback('jean', 'secret');
      });

      const layer = createLayerWithCapabilities({ authentication });

      await vi.waitFor(() => expect(layer.getSource()).toBeInstanceOf(WFSSource));
      expect(authentication).toHaveBeenCalledWith(layer, expect.any(Function));
      expect(requestedHeaders(fetchMock, 1).Authorization).toBe(`Basic ${btoa('jean:secret')}`);
      expect(layer.get('authentication')).toBe('jean');
    });

    it('creates the source and announces the error when no login is given', async () => {
      stubFetch(() => new Response('', { status: 401, statusText: 'Unauthorized' }));
      const authentication = vi.fn((_layer: unknown, callback: (login: string, pwd: string) => void) => {
        callback('', '');
      });

      const layer = createLayerWithCapabilities({ authentication });
      const error = await nextEvent(layer, 'error');

      expect(error).toMatchObject({ status: 401, statusText: 'Unauthorized' });
      expect(layer.getSource()).toBeInstanceOf(WFSSource);
    });

    it('does not ask for credentials when an access token is set', async () => {
      vi.spyOn(console, 'warn').mockImplementation(() => {});
      stubFetch(() => new Response('', { status: 401, statusText: 'Unauthorized' }));
      const authentication = vi.fn();

      const layer = createLayerWithCapabilities({ accessToken: 'expired', authentication });
      const error = await nextEvent(layer, 'error');

      expect(authentication).not.toHaveBeenCalled();
      expect(error).toMatchObject({ status: 401 });
      expect(layer.getSource()).toBeInstanceOf(WFSSource);
    });

    it('announces the error without creating a source when the service refuses a cached layer', async () => {
      stubFetch(() => new Response('', { status: 404, statusText: 'Not Found' }));

      const layer = createLayerWithCapabilities({}, { loadFeatures: vi.fn(), saveFeatures: vi.fn() });
      const error = await nextEvent(layer, 'error');

      expect(error).toMatchObject({ status: 404 });
      expect(layer.getSource()).toBeNull();
    });

    it('creates the source of a cached layer when the service cannot be reached', async () => {
      vi.spyOn(console, 'warn').mockImplementation(() => {});
      stubFetch(() => {
        throw new TypeError('Failed to fetch');
      });

      const layer = createLayerWithCapabilities({}, { loadFeatures: vi.fn(), saveFeatures: vi.fn() });
      const error = await nextEvent(layer, 'error');

      expect(error).toMatchObject({ status: 0, statusText: 'error' });
      expect(layer.getSource()).toBeInstanceOf(WFSSource);
    });
  });

  describe('style', () => {
    it('draws every feature with the default style when the input mask has no attributes', () => {
      const layer = createLayer();

      const [style] = layer.getStyle() as Style[];

      expect(style.getStroke()!.getColor()).toBe('#3399CC');
      expect(style.getStroke()!.getWidth()).toBe(1.25);
      expect(style.getFill()!.getColor()).toBe('rgba(255,255,255,0.4)');
    });

    it('draws a feature without a stroke colour with the default style', () => {
      const style = styleOf(symbologyLayer(), new Feature({ couleur_fond: '#ff0000' }));

      expect(style.getStroke()!.getColor()).toBe('#3399CC');
      expect(style.getFill()!.getColor()).toBe('rgba(255,255,255,0.4)');
    });

    it('draws a feature with the colours, the width and the dashes of its symbology', () => {
      const style = styleOf(symbologyLayer(), new Feature({
        couleur_trait: '#ff0000',
        epaisseur: 3,
        tirets: '4,2',
        couleur_fond: 'rgba(0,0,255,0.5)',
      }));

      expect(style.getStroke()!.getColor()).toBe('#ff0000');
      expect(style.getStroke()!.getWidth()).toBe(3);
      expect(style.getStroke()!.getLineDash()).toEqual([4, 2]);
      expect(style.getFill()!.getColor()).toBe('rgba(0,0,255,0.5)');
      expect(style.getText()).toBeNull();
    });

    it('draws a solid line when the dashes have a single value', () => {
      const style = styleOf(symbologyLayer(), new Feature({ couleur_trait: '#ff0000', tirets: '4' }));

      expect(style.getStroke()!.getLineDash()).toBeNull();
    });

    it('uses the default width and fill colour when the symbology has none', () => {
      const style = styleOf(symbologyLayer(), new Feature({ couleur_trait: '#ff0000' }));

      expect(style.getStroke()!.getWidth()).toBe(1.25);
      expect(style.getFill()!.getColor()).toBe('rgba(255,255,255,0.4)');
    });

    it('reads the symbology by the attribute names when no attribute is titled after it', () => {
      const layer = createLayer({ geoservice: geoserviceWith({ input_mask: { attributes: { nom: { title: 'Nom' } } } }) });

      const style = styleOf(layer, new Feature({ 'symb@sColor': '#00ff00' }));

      expect(style.getStroke()!.getColor()).toBe('#00ff00');
    });

    it('writes the label of the feature with its colours and size', () => {
      const style = styleOf(symbologyLayer(), new Feature({
        couleur_trait: '#ff0000',
        etiquette: 75056,
        couleur_etiquette: '#333333',
        contour_etiquette: '#eeeeee',
        taille_etiquette: 14,
      }));

      const text = style.getText()!;
      expect(text.getText()).toBe('75056');
      expect(text.getFont()).toBe('14px sans-serif');
      expect(text.getFill()!.getColor()).toBe('#333333');
      expect(text.getStroke()!.getColor()).toBe('#eeeeee');
    });

    it('writes the label with the default colours and size', () => {
      const style = styleOf(symbologyLayer(), new Feature({ couleur_trait: '#ff0000', etiquette: 'Mairie' }));

      const text = style.getText()!;
      expect(text.getFont()).toBe('10px sans-serif');
      expect(text.getFill()!.getColor()).toBe('#000');
      expect(text.getStroke()!.getColor()).toBe('#fff');
    });

    it('fills with a pattern when the symbology asks for one', () => {
      const style = styleOf(symbologyLayer(), new Feature({
        couleur_trait: '#ff0000',
        couleur_fond: '#00ff00',
        motif: 'hatch',
        angle_motif: 45,
      }));

      expect(style.getFill()).toMatchObject({
        patternOptions: { pattern: 'hatch', color: 'transparent', size: 2, spacing: 5, angle: 45 },
      });
      expect((style.getFill() as Fill & { patternOptions: { fill: Fill } }).patternOptions.fill.getColor()).toBe('#00ff00');
    });

    it('computes the style of a feature only once', () => {
      const layer = symbologyLayer();
      const styleFunction = layer.getStyle() as (feature: Feature) => Style[];
      const feature = new Feature({ couleur_trait: '#ff0000' });

      expect(styleFunction(feature)).toBe(styleFunction(feature));
    });
  });
});
