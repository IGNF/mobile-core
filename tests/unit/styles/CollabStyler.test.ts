import { describe, expect, it, vi } from 'vitest';
import Feature from 'ol/Feature';
import { asArray } from 'ol/color';
import { LineString, MultiLineString, Point } from 'ol/geom';
import { Circle, Fill, Icon, RegularShape, Style } from 'ol/style';

import { CollabStyler } from '@/styles/CollabStyler';
import type { FeatureTypeConfig } from '@/styles/CollabStyler';
import type { StyleRule } from '@/styles/MobileCoreStyle';

// FontSymbol and FillPattern from ol-ext draw on a canvas as soon as they are created, and Node has no canvas:
// they are replaced by classes that only keep the options they were given.
vi.mock('ol-ext/style/FontSymbol', () => ({
  default: class {
    options: unknown;
    constructor(options: unknown) {
      this.options = options;
    }
  },
}));
vi.mock('ol-ext/style/FillPattern', () => ({
  default: class {
    options: unknown;
    constructor(options: unknown) {
      this.options = options;
    }
  },
}));

const SYMBOL_URI = 'https://espacecollaboratif.ign.fr/api/symbols/borne';
const SVG = '<svg/>';
const MATCHING_COLOR = '#ff0000';
const DIRECTION_FIELD = JSON.stringify({ attribute: 'sens', sensDirect: 'Sens direct', sensInverse: 'Sens inverse' });
// The middle of this line is on its second segment, which goes up.
const BENT_LINE = [[0, 0], [2, 0], [2, 10]];

function featureWith(values: Record<string, unknown> = {}): Feature {
  return new Feature(values);
}

function svgResponse() {
  return { data: new TextEncoder().encode(SVG).buffer, headers: { 'content-type': 'image/svg+xml' } };
}

function createApiClient(response: unknown = svgResponse()) {
  return { getDocument: vi.fn(async (_url: string) => response) };
}

function symbolTableWith(values: Partial<StyleRule> = {}): FeatureTypeConfig {
  return { style: { externalGraphic: 'borne', uri: SYMBOL_URI, ...values } };
}

function styleFor(featureType: FeatureTypeConfig, feature: Feature, resolution = 10): Style {
  return new CollabStyler().getFeatureStyleFn(featureType)(feature, resolution) as Style;
}

// Tells whether the child rule with this condition is chosen for a feature with these values.
function conditionMatches(condition: Record<string, unknown> | string, values: Record<string, unknown>): boolean {
  const style = styleFor({
    style: {
      strokeColor: '#000000',
      // The API sends the condition as an object or as JSON text.
      children: [{ condition: condition as StyleRule['condition'], strokeColor: MATCHING_COLOR }],
    },
  }, featureWith(values));
  return style.getStroke()?.getColor() === MATCHING_COLOR;
}

function roadStyleFn() {
  return new CollabStyler().getFeatureStyleFn({ style: { strokeColor: '#ff0000', directionField: DIRECTION_FIELD } });
}

function optionsOf(mockedStyle: unknown): Record<string, any> {
  return (mockedStyle as { options: Record<string, any> }).options;
}

// The download of a symbol ends a few promises later: a timeout lets them all settle.
function waitForPendingPromises(): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, 0));
}

describe('CollabStyler', () => {
  describe('formatProperties', () => {
    it('replaces a ${name} pattern with the value of the feature', () => {
      const styler = new CollabStyler();

      expect(styler.formatProperties('Rue ${nom}', featureWith({ nom: 'Victor Hugo' }))).toBe('Rue Victor Hugo');
    });

    it('replaces every pattern of the text', () => {
      const styler = new CollabStyler();

      const label = styler.formatProperties('${numero} - ${nom}', featureWith({ numero: 12, nom: 'Rue Victor Hugo' }));

      expect(label).toBe('12 - Rue Victor Hugo');
    });

    // Fixed in 1.0.7: the label showed "undefined" or "null".
    it.each([
      ['a missing value', {}],
      ['a null value', { nom: null }],
    ])('writes an empty text for %s', (_name, values) => {
      const styler = new CollabStyler();

      expect(styler.formatProperties('Nom : ${nom}', featureWith(values))).toBe('Nom : ');
    });

    it('keeps a value of zero', () => {
      const styler = new CollabStyler();

      expect(styler.formatProperties('${voies} voies', featureWith({ voies: 0 }))).toBe('0 voies');
    });

    // A line break next to a pattern made the function call itself forever, and the layer could not be drawn.
    it('replaces the patterns of a text on several lines', () => {
      const styler = new CollabStyler();

      const label = styler.formatProperties('Nom :\n${nom}\n${numero}', featureWith({ nom: 'Rue Victor Hugo', numero: 12 }));

      expect(label).toBe('Nom :\nRue Victor Hugo\n12');
    });

    it('leaves a pattern without its closing brace as it is', () => {
      const styler = new CollabStyler();

      expect(styler.formatProperties('Nom : ${nom', featureWith({ nom: 'Rue' }))).toBe('Nom : ${nom');
    });

    it('writes as it is a value that contains a pattern', () => {
      const styler = new CollabStyler();

      expect(styler.formatProperties('Nom : ${nom}', featureWith({ nom: '${nom}' }))).toBe('Nom : ${nom}');
    });

    it('returns a text without pattern as it is', () => {
      const styler = new CollabStyler();

      expect(styler.formatProperties('Route', featureWith({ nom: 'Rue' }))).toBe('Route');
    });

    it('returns a value that is not a text as it is', () => {
      const styler = new CollabStyler();
      const color = [255, 0, 0, 1];

      expect(styler.formatProperties(3, featureWith())).toBe(3);
      expect(styler.formatProperties(color, featureWith())).toBe(color);
    });
  });

  describe('formatFeatureStyle', () => {
    it('fills the patterns of every property of the rule and keeps the other values', () => {
      const styler = new CollabStyler();

      const fstyle = styler.formatFeatureStyle(
        { label: '${nom}', fillColor: '${couleur}', strokeWidth: 2 },
        featureWith({ nom: 'Rue', couleur: '#00ff00' }),
      );

      expect(fstyle).toEqual({ label: 'Rue', fillColor: '#00ff00', strokeWidth: 2 });
    });

    it('returns an empty style without rule', () => {
      const styler = new CollabStyler();

      expect(styler.formatFeatureStyle(undefined as unknown as StyleRule, featureWith())).toEqual({});
    });
  });

  describe('strokeLineDash', () => {
    it.each([
      ['dot', [1, 6]],
      ['dash', [6, 6]],
      ['dashdot', [6, 12, 1, 12]],
      ['longdash', [12, 6]],
      ['longdashdot', [12, 12, 1, 12]],
    ] as const)('draws a %s line with dashes in proportion to the width', (strokeDashstyle, lineDash) => {
      const styler = new CollabStyler();

      expect(styler.strokeLineDash({ strokeDashstyle, strokeWidth: 3 })).toEqual(lineDash);
    });

    it('counts a width of 2 when the rule has none', () => {
      const styler = new CollabStyler();

      expect(styler.strokeLineDash({ strokeDashstyle: 'dash' })).toEqual([4, 4]);
    });

    it('returns no dash for a solid line', () => {
      const styler = new CollabStyler();

      expect(styler.strokeLineDash({ strokeWidth: 3 })).toBeUndefined();
    });
  });

  describe('stroke', () => {
    it('builds a stroke from the color, the width, the dashes and the line cap of the rule', () => {
      const styler = new CollabStyler();

      const stroke = styler.stroke({ strokeColor: '#ff0000', strokeWidth: 3, strokeDashstyle: 'dash', strokeLinecap: 'square' })!;

      expect(stroke.getColor()).toBe('#ff0000');
      expect(stroke.getWidth()).toBe(3);
      expect(stroke.getLineDash()).toEqual([6, 6]);
      expect(stroke.getLineCap()).toBe('square');
    });

    it('draws a solid blue line 1 px wide with round caps by default', () => {
      const styler = new CollabStyler();

      const stroke = styler.stroke({})!;

      expect(stroke.getColor()).toBe('#00f');
      expect(stroke.getWidth()).toBe(1);
      expect(stroke.getLineDash()).toBeNull();
      expect(stroke.getLineCap()).toBe('round');
    });

    it('reads a width given as text', () => {
      const styler = new CollabStyler();

      const stroke = styler.stroke({ strokeWidth: '4' as unknown as number })!;

      expect(stroke.getWidth()).toBe(4);
    });

    it('returns no stroke when the stroke is fully transparent', () => {
      const styler = new CollabStyler();

      expect(styler.stroke({ strokeColor: '#ff0000', strokeOpacity: 0 })).toBeUndefined();
    });

    // The opacity was written in a fifth element of the color, so the line stayed opaque.
    it('applies the stroke opacity to the color', () => {
      const styler = new CollabStyler();

      expect(styler.stroke({ strokeColor: '#00ff00', strokeOpacity: 0.5 })!.getColor()).toEqual([0, 255, 0, 0.5]);
      expect(styler.stroke({ strokeColor: [0, 0, 255, 1], strokeOpacity: 0.25 })!.getColor()).toEqual([0, 0, 255, 0.25]);
    });

    it('uses the dashes given by the rule', () => {
      const styler = new CollabStyler();

      expect(styler.stroke({ strokeLineDash: [10, 5] })!.getLineDash()).toEqual([10, 5]);
    });

    it('leaves the other strokes of the same color unchanged', () => {
      const styler = new CollabStyler();

      const halfTransparent = styler.stroke({ strokeColor: '#00ff00', strokeOpacity: 0.5 })!;
      styler.stroke({ strokeColor: '#00ff00', strokeOpacity: 0.2 });

      expect(halfTransparent.getColor()).toEqual([0, 255, 0, 0.5]);
      expect(asArray('#00ff00')).toEqual([0, 255, 0, 1]);
    });
  });

  describe('fill', () => {
    it('builds a fill from the color of the rule', () => {
      const styler = new CollabStyler();

      expect((styler.fill({ fillColor: '#ff8800' }) as Fill).getColor()).toBe('#ff8800');
    });

    it('fills in half-transparent white by default', () => {
      const styler = new CollabStyler();

      expect((styler.fill({}) as Fill).getColor()).toBe('rgba(255,255,255,0.5)');
    });

    it('applies the fill opacity to the color', () => {
      const styler = new CollabStyler();

      expect((styler.fill({ fillColor: '#ff8800', fillOpacity: 0.4 }) as Fill).getColor()).toEqual([255, 136, 0, 0.4]);
      expect((styler.fill({ fillColor: [0, 0, 255, 1], fillOpacity: 0.25 }) as Fill).getColor()).toEqual([0, 0, 255, 0.25]);
    });

    it('returns no fill when the fill is fully transparent', () => {
      const styler = new CollabStyler();

      expect(styler.fill({ fillColor: '#ff8800', fillOpacity: 0 })).toBeUndefined();
    });

    // The opacity was written in the array OpenLayers keeps for the color, shared by every style of that color.
    it('leaves the other fills of the same color unchanged', () => {
      const styler = new CollabStyler();

      const halfTransparent = styler.fill({ fillColor: '#ff0000', fillOpacity: 0.5 }) as Fill;
      styler.fill({ fillColor: '#ff0000', fillOpacity: 0.2 });

      expect(halfTransparent.getColor()).toEqual([255, 0, 0, 0.5]);
      expect(asArray('#ff0000')).toEqual([255, 0, 0, 1]);
    });

    it('fills with a pattern drawn over the fill color', () => {
      const styler = new CollabStyler();

      const options = optionsOf(styler.fill({ fillColor: '#ff8800', fillPattern: 'hatch', patternColor: '#000000' }));

      expect(options).toMatchObject({ pattern: 'hatch', color: '#000000', angle: 45 });
      expect(options.fill.getColor()).toBe('#ff8800');
    });
  });

  describe('text', () => {
    it('returns no text without label', () => {
      const styler = new CollabStyler();

      expect(styler.text({ fontSize: 14 })).toBeUndefined();
    });

    it('builds a text from the label, the font, the colors and the position of the rule', () => {
      const styler = new CollabStyler();

      const text = styler.text({
        label: 'Rue',
        fontWeight: 'bold',
        fontSize: 14,
        fontFamily: 'Arial',
        fontColor: '#333333',
        labelOutlineColor: '#ffff00',
        labelOutlineWidth: 3,
        labelXOffset: 5,
        labelYOffset: 10,
        labelRotation: 0.5,
      })!;

      expect(text.getText()).toBe('Rue');
      expect(text.getFont()).toBe('bold 14px Arial');
      expect(text.getFill()?.getColor()).toBe('#333333');
      expect(text.getStroke()?.getColor()).toBe('#ffff00');
      expect(text.getStroke()?.getWidth()).toBe(3);
      expect(text.getOffsetX()).toBe(5);
      // The rules count the offset upwards, OpenLayers downwards.
      expect(text.getOffsetY()).toBe(-10);
      expect(text.getRotation()).toBe(0.5);
    });

    it('writes in black 12 px with a white outline, from the left of the point, by default', () => {
      const styler = new CollabStyler();

      const text = styler.text({ label: 'Rue' })!;

      // The font starts with the weight, empty here.
      expect(text.getFont()?.trim()).toBe('12px Sans-serif');
      expect(text.getFill()?.getColor()).toBe('#000');
      expect(text.getStroke()?.getColor()).toBe('#fff');
      expect(text.getStroke()?.getWidth()).toBe(2);
      expect(text.getTextAlign()).toBe('left');
      expect(text.getTextBaseline()).toBe('middle');
      expect(text.getOffsetX()).toBe(0);
      expect(text.getRotation()).toBe(0);
    });
  });

  describe('getDefaultCircleImage', () => {
    it('returns a half-transparent red circle with a white outline', () => {
      const styler = new CollabStyler();

      const circle = styler.getDefaultCircleImage();

      expect(circle.getRadius()).toBe(10);
      expect(circle.getFill()?.getColor()).toBe('rgba(255,0,0,.5)');
      expect(circle.getStroke()?.getColor()).toBe('#fff');
    });
  });

  describe('setImage', () => {
    it.each([
      ['cross', 4, 0, 0],
      ['square', 4, undefined, Math.PI / 4],
      ['triangle', 3, undefined, 0],
      ['star', 5, 3, 0],
      ['x', 4, 0, Math.PI / 4],
    ] as const)('draws a %s as a regular shape', (graphicName, points, radius2, rotation) => {
      const styler = new CollabStyler();
      const style = new Style({});

      styler.setImage(style, { graphicName, pointRadius: 6, fillColor: '#ff8800', strokeColor: '#000000' }, featureWith());

      const shape = style.getImage() as RegularShape;
      expect(shape.getPoints()).toBe(points);
      expect(shape.getRadius()).toBe(6);
      expect(shape.getRadius2()).toBe(radius2);
      expect(shape.getRotation()).toBe(rotation);
      expect(shape.getFill()?.getColor()).toBe('#ff8800');
      expect(shape.getStroke()?.getColor()).toBe('#000000');
    });

    it('draws a circle of the point radius when the rule names no shape', () => {
      const styler = new CollabStyler();
      const style = new Style({});

      styler.setImage(style, { pointRadius: 7, fillColor: '#ff8800' }, featureWith());

      const circle = style.getImage() as Circle;
      expect(circle).toBeInstanceOf(Circle);
      expect(circle.getRadius()).toBe(7);
      expect(circle.getFill()?.getColor()).toBe('#ff8800');
    });

    it('draws a circle of radius 5 by default', () => {
      const styler = new CollabStyler();
      const style = new Style({});

      styler.setImage(style, {}, featureWith());

      expect((style.getImage() as Circle).getRadius()).toBe(5);
    });

    it.each([
      ['lightning', 'fa-bolt'],
      ['church', 'fa-venus'],
    ] as const)('draws a %s with a glyph of the symbol font', (graphicName, glyph) => {
      const styler = new CollabStyler();
      const style = new Style({});

      styler.setImage(style, { graphicName, pointRadius: 8 }, featureWith());

      expect(optionsOf(style.getImage())).toMatchObject({ glyph, radius: 8, rotation: Math.PI });
    });

    it('uses the image of the rule as an icon, and the same icon for the same image', () => {
      const styler = new CollabStyler();
      const first = new Style({});
      const second = new Style({});

      styler.setImage(first, { img: 'blob:borne' }, featureWith());
      styler.setImage(second, { img: 'blob:borne' }, featureWith());

      expect((first.getImage() as Icon).getSrc()).toBe('blob:borne');
      expect(second.getImage()).toBe(first.getImage());
    });

    // Fixed in 1.0.2: the symbol was loaded from its URL without the authentication the API requires.
    it('shows the default circle, not the URL of the symbol, until the symbol is downloaded', () => {
      const styler = new CollabStyler();
      const style = new Style({});

      styler.setImage(style, { externalGraphic: 'borne', uri: SYMBOL_URI }, featureWith());

      expect(style.getImage()).not.toBeInstanceOf(Icon);
      expect((style.getImage() as Circle).getRadius()).toBe(10);
    });

    it('takes the symbol name "undefined" written by the API for no symbol', () => {
      const styler = new CollabStyler();
      const style = new Style({});

      styler.setImage(style, { externalGraphic: 'undefined', pointRadius: 7 }, featureWith());

      expect((style.getImage() as Circle).getRadius()).toBe(7);
    });
  });

  describe('getGlyph', () => {
    it.each([
      ['lightning', 'fa-bolt'],
      ['church', 'fa-venus'],
      ['circle', null],
    ])('gives the glyph of a %s', (graphicName, glyph) => {
      const styler = new CollabStyler();

      expect(styler.getGlyph(graphicName)).toBe(glyph);
    });
  });

  describe('getUrls', () => {
    it('lists the symbols of the style, of its children and of the other styles of the table', () => {
      const styler = new CollabStyler();

      const urls = styler.getUrls({
        style: {
          externalGraphic: 'borne',
          uri: 'https://symbols/borne',
          children: [{ externalGraphic: 'pylone', uri: 'https://symbols/pylone' }],
        },
        styles: [{ externalGraphic: 'antenne', uri: 'https://symbols/antenne' }],
      });

      expect(urls).toEqual({
        borne: 'https://symbols/borne',
        pylone: 'https://symbols/pylone',
        antenne: 'https://symbols/antenne',
      });
    });

    it('skips the rules without symbol name or without URL', () => {
      const styler = new CollabStyler();

      const urls = styler.getUrls({
        styles: [
          { externalGraphic: 'borne' },
          { uri: 'https://symbols/pylone' },
          { externalGraphic: 'undefined', uri: 'https://symbols/antenne' },
        ],
      });

      expect(urls).toEqual({});
    });
  });

  // Fixed in 1.0.2: the symbols are downloaded through the API client, which adds the authentication.
  describe('getSymbolURI', () => {
    it('downloads the symbol through the API client, at the size asked for', () => {
      const apiClient = createApiClient();
      const styler = new CollabStyler({ apiClient });

      styler.getSymbolURI(symbolTableWith(), 'borne', 24, 32, featureWith());

      expect(apiClient.getDocument).toHaveBeenCalledWith(`${SYMBOL_URI}?width=24&height=32`);
      // getDocument reads the token from its client: it must be called on the client.
      expect(apiClient.getDocument.mock.contexts[0]).toBe(apiClient);
    });

    it('adds the size to the parameters already in the URL of the symbol', () => {
      const apiClient = createApiClient();
      const styler = new CollabStyler({ apiClient });

      styler.getSymbolURI(symbolTableWith({ uri: `${SYMBOL_URI}?version=2` }), 'borne', 16, 16, featureWith());

      expect(apiClient.getDocument).toHaveBeenCalledWith(`${SYMBOL_URI}?version=2&width=16&height=16`);
    });

    it('returns nothing during the download, then the downloaded symbol, and redraws the feature', async () => {
      vi.spyOn(URL, 'createObjectURL').mockReturnValue('blob:borne');
      const apiClient = createApiClient();
      const styler = new CollabStyler({ apiClient });
      const feature = featureWith();
      const onChange = vi.fn();
      feature.on('change', onChange);

      expect(styler.getSymbolURI(symbolTableWith(), 'borne', 16, 16, feature)).toBeNull();
      await waitForPendingPromises();

      expect(onChange).toHaveBeenCalled();
      expect(styler.getSymbolURI(symbolTableWith(), 'borne', 16, 16, feature)).toBe('blob:borne');
      expect(apiClient.getDocument).toHaveBeenCalledTimes(1);
    });

    it('asks the API only once for a symbol being downloaded', () => {
      const apiClient = createApiClient();
      const styler = new CollabStyler({ apiClient });

      styler.getSymbolURI(symbolTableWith(), 'borne', 16, 16, featureWith());
      styler.getSymbolURI(symbolTableWith(), 'borne', 16, 16, featureWith());

      expect(apiClient.getDocument).toHaveBeenCalledTimes(1);
    });

    it('downloads the symbol again for another size', async () => {
      vi.spyOn(URL, 'createObjectURL').mockReturnValue('blob:borne');
      const apiClient = createApiClient();
      const styler = new CollabStyler({ apiClient });

      styler.getSymbolURI(symbolTableWith(), 'borne', 16, 16, featureWith());
      await waitForPendingPromises();
      styler.getSymbolURI(symbolTableWith(), 'borne', 32, 32, featureWith());

      expect(apiClient.getDocument).toHaveBeenLastCalledWith(`${SYMBOL_URI}?width=32&height=32`);
      expect(apiClient.getDocument).toHaveBeenCalledTimes(2);
    });

    it.each([
      ['an ArrayBuffer, as axios gives it', new TextEncoder().encode(SVG).buffer, { 'content-type': 'image/svg+xml' }],
      ['a base64 text, as CapacitorHttp gives it', btoa(SVG), { 'Content-Type': 'image/svg+xml' }],
      ['a typed array', new TextEncoder().encode(SVG), { 'content-type': 'image/svg+xml' }],
    ])('makes an image of a symbol received as %s', async (_name, data, headers) => {
      const createObjectURL = vi.spyOn(URL, 'createObjectURL').mockReturnValue('blob:borne');
      const styler = new CollabStyler({ apiClient: createApiClient({ data, headers }) });

      styler.getSymbolURI(symbolTableWith(), 'borne', 16, 16, featureWith());
      await waitForPendingPromises();

      const image = createObjectURL.mock.calls[0][0] as Blob;
      expect(image.type).toBe('image/svg+xml');
      expect(await image.text()).toBe(SVG);
    });

    it('takes a Blob received as it is', async () => {
      const createObjectURL = vi.spyOn(URL, 'createObjectURL').mockReturnValue('blob:borne');
      const blob = new Blob([SVG], { type: 'image/svg+xml' });
      const styler = new CollabStyler({ apiClient: createApiClient({ data: blob }) });

      styler.getSymbolURI(symbolTableWith(), 'borne', 16, 16, featureWith());
      await waitForPendingPromises();

      expect(createObjectURL).toHaveBeenCalledWith(blob);
    });

    it('takes a symbol received without content type for a PNG image', async () => {
      const createObjectURL = vi.spyOn(URL, 'createObjectURL').mockReturnValue('blob:borne');
      const styler = new CollabStyler({ apiClient: createApiClient({ data: new TextEncoder().encode(SVG).buffer }) });

      styler.getSymbolURI(symbolTableWith(), 'borne', 16, 16, featureWith());
      await waitForPendingPromises();

      expect((createObjectURL.mock.calls[0][0] as Blob).type).toBe('image/png');
    });

    it('takes the URL of the rule when the symbol is not listed in the styles of the table', () => {
      const apiClient = createApiClient();
      const styler = new CollabStyler({ apiClient });

      styler.getSymbolURI({}, 'borne', 16, 16, featureWith(), SYMBOL_URI);

      expect(apiClient.getDocument).toHaveBeenCalledWith(`${SYMBOL_URI}?width=16&height=16`);
    });

    it('prefers the URL listed in the styles of the table to the URL of the rule', () => {
      const apiClient = createApiClient();
      const styler = new CollabStyler({ apiClient });

      styler.getSymbolURI(symbolTableWith(), 'borne', 16, 16, featureWith(), 'https://other/borne');

      expect(apiClient.getDocument).toHaveBeenCalledWith(`${SYMBOL_URI}?width=16&height=16`);
    });

    it('returns nothing and warns for a symbol without URL', () => {
      const warn = vi.spyOn(console, 'warn').mockImplementation(() => {});
      const apiClient = createApiClient();
      const styler = new CollabStyler({ apiClient });

      expect(styler.getSymbolURI({}, 'borne', 16, 16, featureWith())).toBeNull();
      expect(apiClient.getDocument).not.toHaveBeenCalled();
      expect(warn).toHaveBeenCalled();
    });

    it('returns nothing and warns without API client', () => {
      const warn = vi.spyOn(console, 'warn').mockImplementation(() => {});
      const styler = new CollabStyler();

      expect(styler.getSymbolURI(symbolTableWith(), 'borne', 16, 16, featureWith())).toBeNull();
      expect(warn).toHaveBeenCalled();
    });

    it('downloads again a symbol whose download failed', async () => {
      const warn = vi.spyOn(console, 'warn').mockImplementation(() => {});
      const apiClient = createApiClient();
      apiClient.getDocument.mockRejectedValueOnce(new Error('Network down'));
      const styler = new CollabStyler({ apiClient });

      styler.getSymbolURI(symbolTableWith(), 'borne', 16, 16, featureWith());
      await waitForPendingPromises();
      styler.getSymbolURI(symbolTableWith(), 'borne', 16, 16, featureWith());

      expect(warn).toHaveBeenCalledWith('Failed to load symbol from API', expect.any(Error));
      expect(apiClient.getDocument).toHaveBeenCalledTimes(2);
    });

    it.each([
      ['no response', null],
      ['a response without data', { data: undefined }],
      ['a text that is not base64', { data: 'not base64!' }],
    ])('keeps no symbol from %s', async (_name, response) => {
      const warn = vi.spyOn(console, 'warn').mockImplementation(() => {});
      const apiClient = createApiClient(response);
      const styler = new CollabStyler({ apiClient });

      styler.getSymbolURI(symbolTableWith(), 'borne', 16, 16, featureWith());
      await waitForPendingPromises();

      expect(styler.getSymbolURI(symbolTableWith(), 'borne', 16, 16, featureWith())).toBeNull();
      expect(warn).toHaveBeenCalledWith('Failed to convert symbol response to an image URL', 'borne');
    });
  });

  describe('loadSymbolCache', () => {
    it('gives the symbols already on the device without downloading them', () => {
      const apiClient = createApiClient();
      const styler = new CollabStyler({ apiClient });

      styler.loadSymbolCache([{ name: 'borne_16x16', nativeURL: 'file:///symbols/borne.png' }]);

      expect(styler.getSymbolURI(symbolTableWith(), 'borne', 16, 16, featureWith())).toBe('file:///symbols/borne.png');
      expect(apiClient.getDocument).not.toHaveBeenCalled();
    });
  });

  describe('defaultStyleFn', () => {
    it('draws a feature in half-transparent white with a thin blue outline', () => {
      const style = new CollabStyler().defaultStyleFn(featureWith(), 10) as Style;

      expect(style.getFill()?.getColor()).toBe('rgba(255,255,255,0.5)');
      expect(style.getStroke()?.getColor()).toBe('#00f');
      expect(style.getStroke()?.getWidth()).toBe(1);
      expect((style.getImage() as Circle).getRadius()).toBe(5);
      expect(style.getText()).toBeNull();
    });
  });

  describe('getFeatureStyleFn', () => {
    it('draws the feature with the fill, the stroke and the point of the rule', () => {
      const style = styleFor(
        { style: { fillColor: '#ff8800', strokeColor: '#000000', strokeWidth: 2, pointRadius: 6 } },
        featureWith(),
      );

      expect(style.getFill()?.getColor()).toBe('#ff8800');
      expect(style.getStroke()?.getColor()).toBe('#000000');
      expect(style.getStroke()?.getWidth()).toBe(2);
      expect((style.getImage() as Circle).getRadius()).toBe(6);
    });

    it('leaves out the fill and the stroke that are fully transparent', () => {
      const style = styleFor({ style: { fillOpacity: 0, strokeOpacity: 0 } }, featureWith());

      expect(style.getFill()).toBeNull();
      expect(style.getStroke()).toBeNull();
    });

    describe('labels', () => {
      it('writes the label with the values of the feature', () => {
        const style = styleFor({ style: { label: 'Rue ${nom}' } }, featureWith({ nom: 'Victor Hugo' }));

        expect(style.getText()?.getText()).toBe('Rue Victor Hugo');
      });

      // Fixed in 1.0.7: the label showed "undefined" or "null".
      it.each([
        ['a missing value', {}],
        ['a null value', { nom: null }],
      ])('writes nothing for %s in the label', (_name, values) => {
        const style = styleFor({ style: { label: 'Rue ${nom}' } }, featureWith(values));

        expect(style.getText()?.getText()).toBe('Rue ');
      });

      it('shows no label when the value of the label is empty', () => {
        const style = styleFor({ style: { label: '${nom}' } }, featureWith({ nom: null }));

        expect(style.getText()).toBeNull();
      });
    });

    describe('conditions of the child rules', () => {
      it('uses the first child rule whose condition holds', () => {
        const style = styleFor({
          style: {
            strokeColor: '#000000',
            children: [
              { condition: { nature: 'Chemin' }, strokeColor: '#00ff00' },
              { condition: { nature: 'Route' }, strokeColor: '#ff0000' },
              { condition: { largeur: { $gt: 5 } }, strokeColor: '#0000ff' },
            ],
          },
        }, featureWith({ nature: 'Route', largeur: 7 }));

        expect(style.getStroke()?.getColor()).toBe('#ff0000');
      });

      it('uses the parent rule when no condition holds', () => {
        const style = styleFor({
          style: { strokeColor: '#000000', children: [{ condition: { nature: 'Chemin' }, strokeColor: '#00ff00' }] },
        }, featureWith({ nature: 'Route' }));

        expect(style.getStroke()?.getColor()).toBe('#000000');
      });

      it('chooses the child rule feature by feature', () => {
        const styleFn = new CollabStyler().getFeatureStyleFn({
          style: { strokeColor: '#000000', children: [{ condition: { nature: 'Route' }, strokeColor: '#ff0000' }] },
        });

        const road = styleFn(featureWith({ nature: 'Route' }), 10) as Style;
        const path = styleFn(featureWith({ nature: 'Chemin' }), 10) as Style;

        expect(road.getStroke()?.getColor()).toBe('#ff0000');
        expect(path.getStroke()?.getColor()).toBe('#000000');
      });

      it('reads a condition written as JSON text', () => {
        expect(conditionMatches(JSON.stringify({ nature: 'Route' }), { nature: 'Route' })).toBe(true);
      });

      it('skips a child whose condition is not valid JSON', () => {
        expect(conditionMatches('{nature: Route', { nature: 'Route' })).toBe(false);
      });

      it.each<[string, Record<string, unknown>, Record<string, unknown>]>([
        ['an equal value', { nature: 'Route' }, { nature: 'Route' }],
        ['$eq', { nature: { $eq: 'Route' } }, { nature: 'Route' }],
        ['$ne', { nature: { $ne: 'Chemin' } }, { nature: 'Route' }],
        ['$gt on a number written as text', { largeur: { $gt: 5 } }, { largeur: '7' }],
        ['$gte', { largeur: { $gte: 7 } }, { largeur: 7 }],
        ['$lt', { largeur: { $lt: 8 } }, { largeur: 7 }],
        ['$lte', { largeur: { $lte: 7 } }, { largeur: 7 }],
        ['$in', { nature: { $in: ['Route', 'Chemin'] } }, { nature: 'Chemin' }],
        ['$in on a list of values', { usages: { $in: ['Sport'] } }, { usages: ['Culte', 'Sport'] }],
        ['$nin', { nature: { $nin: ['Sentier'] } }, { nature: 'Route' }],
        ['$nin on a list of values', { usages: { $nin: ['Sport'] } }, { usages: ['Culte'] }],
        ['$exists', { nom: { $exists: true } }, { nom: 'Rue' }],
        ['$exists: false', { nom: { $exists: false } }, {}],
        ['$regex with options', { nom: { $regex: '^rue', $options: 'i' } }, { nom: 'Rue de la Paix' }],
        ['two operators on a value', { largeur: { $gt: 5, $lt: 10 } }, { largeur: 7 }],
        ['$and', { $and: [{ nature: 'Route' }, { largeur: { $gt: 5 } }] }, { nature: 'Route', largeur: 7 }],
        ['$or', { $or: [{ nature: 'Chemin' }, { nature: 'Route' }] }, { nature: 'Route' }],
        ['$nor', { $nor: [{ nature: 'Chemin' }] }, { nature: 'Route' }],
        ['$not', { $not: { nature: 'Chemin' } }, { nature: 'Route' }],
        ['a path in an object', { 'adresse.commune': 'Paris' }, { adresse: { commune: 'Paris' } }],
        ['an equal list', { codes: ['A', 'B'] }, { codes: ['A', 'B'] }],
      ])('chooses a child whose condition holds: %s', (_name, condition, values) => {
        expect(conditionMatches(condition, values)).toBe(true);
      });

      it.each<[string, Record<string, unknown>, Record<string, unknown>]>([
        ['another value', { nature: 'Route' }, { nature: 'Chemin' }],
        ['$ne on the same value', { nature: { $ne: 'Route' } }, { nature: 'Route' }],
        ['$gt on a smaller number', { largeur: { $gt: 5 } }, { largeur: 3 }],
        ['$in on a value out of the list', { nature: { $in: ['Route'] } }, { nature: 'Chemin' }],
        ['$in on a list of other values', { usages: { $in: ['Sport'] } }, { usages: ['Culte'] }],
        ['$nin on a value of the list', { nature: { $nin: ['Route'] } }, { nature: 'Route' }],
        ['$nin on a list sharing a value', { usages: { $nin: ['Sport'] } }, { usages: ['Culte', 'Sport'] }],
        ['$exists on a missing value', { nom: { $exists: true } }, {}],
        ['$regex on a value that is not text', { numero: { $regex: '^1' } }, { numero: 12 }],
        ['one of two operators', { largeur: { $gt: 5, $lt: 6 } }, { largeur: 7 }],
        ['$and with a false condition', { $and: [{ nature: 'Route' }, { largeur: { $gt: 5 } }] }, { nature: 'Route', largeur: 3 }],
        ['$or without true condition', { $or: [{ nature: 'Chemin' }, { nature: 'Sentier' }] }, { nature: 'Route' }],
        ['$nor with a true condition', { $nor: [{ nature: 'Route' }] }, { nature: 'Route' }],
        ['$not on a true condition', { $not: { nature: 'Route' } }, { nature: 'Route' }],
        ['a path through a missing object', { 'adresse.commune': 'Paris' }, {}],
        ['a list of another length', { codes: ['A', 'B'] }, { codes: ['A'] }],
        ['a list with another value', { codes: ['A', 'B'] }, { codes: ['A', 'C'] }],
        ['an unknown operator', { nature: { $size: 1 } }, { nature: 'Route' }],
        ['$in without list', { nature: { $in: 'Route' } }, { nature: 'Route' }],
        ['$nin without list', { nature: { $nin: 'Chemin' } }, { nature: 'Route' }],
        ['$and without list', { $and: { nature: 'Route' } }, { nature: 'Route' }],
      ])('skips a child whose condition does not hold: %s', (_name, condition, values) => {
        expect(conditionMatches(condition, values)).toBe(false);
      });
    });

    // Fixed in 1.0.2: the symbol was loaded from its URL without the authentication the API requires.
    describe('symbols', () => {
      it('shows the default circle during the download, then the symbol downloaded through the API client', async () => {
        vi.spyOn(URL, 'createObjectURL').mockReturnValue('blob:borne');
        const apiClient = createApiClient();
        const styleFn = new CollabStyler({ apiClient }).getFeatureStyleFn(symbolTableWith({ graphicWidth: 24, graphicHeight: 32 }));
        const feature = featureWith();

        const duringDownload = styleFn(feature, 10) as Style;
        await waitForPendingPromises();
        const afterDownload = styleFn(feature, 10) as Style;

        expect(apiClient.getDocument).toHaveBeenCalledWith(`${SYMBOL_URI}?width=24&height=32`);
        expect((duringDownload.getImage() as Circle).getRadius()).toBe(10);
        expect((afterDownload.getImage() as Icon).getSrc()).toBe('blob:borne');
      });

      it('shows the default circle when there is no API client to download the symbol', () => {
        vi.spyOn(console, 'warn').mockImplementation(() => {});

        const style = styleFor(symbolTableWith(), featureWith());

        expect((style.getImage() as Circle).getRadius()).toBe(10);
      });

      it('takes the symbol named by an attribute of the feature from the symbols on the device', () => {
        const styleFn = new CollabStyler().getFeatureStyleFn(
          { style: { name: 'bornes' }, symbo_attribute: { name: 'type' } },
          undefined,
          { directoryList: [{ name: 'bornes_incendie_16x16', nativeURL: 'file:///symbols/bornes_incendie.png' }] },
        );

        const style = styleFn(featureWith({ type: 'incendie' }), 10) as Style;

        expect((style.getImage() as Icon).getSrc()).toBe('file:///symbols/bornes_incendie.png');
      });
    });

    describe('presets', () => {
      it('uses the preset named like the table when the table has no style', () => {
        const styleFn = new CollabStyler().getFeatureStyleFn({ name: 'detruit' });

        const destroyed = styleFn(featureWith({ detruit: true }), 10) as Style[];
        const standing = styleFn(featureWith({ detruit: false }), 10) as Style[];

        expect(destroyed).toHaveLength(1);
        expect(destroyed[0].getStroke()?.getColor()).toEqual([255, 0, 0, 0.5]);
        expect(standing).toEqual([]);
      });

      it('prefers the style of the table to the preset of the same name', () => {
        const style = styleFor({ name: 'detruit', style: { strokeColor: '#123456' } }, featureWith({ detruit: true }));

        expect(style.getStroke()?.getColor()).toBe('#123456');
      });

      // The preset got the table as options and no resolution: toponyme wrote nothing, at any zoom.
      it('gives the preset its default options and the resolution', () => {
        const styleFn = new CollabStyler().getFeatureStyleFn({ name: 'toponyme' });
        const city = featureWith({ nom: 'Paris' });

        const zoomedIn = styleFn(city, 1) as Style[];
        const zoomedOut = styleFn(city, 10) as Style[];

        expect(zoomedIn[0].getText()?.getText()).toBe('Paris');
        expect(zoomedOut).toEqual([]);
      });

      it('uses the default style for a table without style nor preset', () => {
        const style = styleFor({ name: 'reseau_routier' }, featureWith());

        expect(style.getStroke()?.getColor()).toBe('#00f');
      });
    });

    describe('direction arrows', () => {
      it('adds an arrow along the middle of the line in the direct direction', () => {
        const feature = featureWith({ geometry: new LineString(BENT_LINE), sens: 'Sens direct' });

        const [style, arrow] = roadStyleFn()(feature, 1) as Style[];

        expect(style.getStroke()?.getColor()).toBe('#ff0000');
        expect(arrow.getText()?.getText()).toBe('›');
        expect(arrow.getText()?.getRotation()).toBeCloseTo(-Math.PI / 2);
      });

      it('turns the arrow back in the inverse direction', () => {
        const feature = featureWith({ geometry: new LineString(BENT_LINE), sens: 'Sens inverse' });

        const [, arrow] = roadStyleFn()(feature, 1) as Style[];

        expect(arrow.getText()?.getRotation()).toBeCloseTo(Math.PI / 2);
      });

      it('follows the first line of a multiline', () => {
        const geometry = new MultiLineString([BENT_LINE, [[50, 50], [60, 50]]]);

        const [, arrow] = roadStyleFn()(featureWith({ geometry, sens: 'Sens direct' }), 1) as Style[];

        expect(arrow.getText()?.getRotation()).toBeCloseTo(-Math.PI / 2);
      });

      it('shows no arrow from a resolution of 2', () => {
        const feature = featureWith({ geometry: new LineString(BENT_LINE), sens: 'Sens direct' });

        expect(roadStyleFn()(feature, 2)).toBeInstanceOf(Style);
      });

      it('shows no arrow for a road in both directions', () => {
        const feature = featureWith({ geometry: new LineString(BENT_LINE), sens: 'Double sens' });

        expect(roadStyleFn()(feature, 1)).toBeInstanceOf(Style);
      });

      it('shows no arrow on a point', () => {
        const feature = featureWith({ geometry: new Point([0, 0]), sens: 'Sens direct' });

        expect(roadStyleFn()(feature, 1)).toBeInstanceOf(Style);
      });

      it('shows no arrow when the direction field misses the attribute or a direction', () => {
        const styleFn = new CollabStyler().getFeatureStyleFn({
          style: { directionField: JSON.stringify({ attribute: 'sens', sensDirect: 'Sens direct' }) },
        });
        const feature = featureWith({ geometry: new LineString(BENT_LINE), sens: 'Sens direct' });

        expect(styleFn(feature, 1)).toBeInstanceOf(Style);
      });

      it('ignores a direction field that is not valid JSON', () => {
        vi.spyOn(console, 'log').mockImplementation(() => {});
        const styleFn = new CollabStyler().getFeatureStyleFn({ style: { directionField: '{attribute: sens' } });
        const feature = featureWith({ geometry: new LineString(BENT_LINE), sens: 'Sens direct' });

        expect(styleFn(feature, 1)).toBeInstanceOf(Style);
      });
    });
  });

  describe('getFeatureStyleFunction', () => {
    it('downloads the symbols with the user manager of the source options, at 16 px by default', () => {
      const apiClient = createApiClient();

      const styleFn = CollabStyler.getFeatureStyleFunction(symbolTableWith(), '', { userManager: { apiClient } });
      styleFn(featureWith(), 10);

      expect(apiClient.getDocument).toHaveBeenCalledWith(`${SYMBOL_URI}?width=16&height=16`);
    });
  });
});
