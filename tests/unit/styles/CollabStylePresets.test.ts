import { describe, expect, it, vi } from 'vitest';
import Feature from 'ol/Feature';
import { LineString } from 'ol/geom';
import { Circle, Style } from 'ol/style';

import { CollabStyler } from '@/styles/CollabStyler';
import { CollabStylePresets } from '@/styles/CollabStylePresets';

const LINE_GOING_UP = [[0, 0], [0, 10]];

function createPresets(): CollabStylePresets {
  return new CollabStyler().presets;
}

function featureWith(values: Record<string, unknown> = {}): Feature {
  return new Feature(values);
}

function roadWith(values: Record<string, unknown>): Feature {
  return featureWith({ geometry: new LineString(LINE_GOING_UP), ...values });
}

describe('CollabStylePresets', () => {
  describe('zombie', () => {
    it.each([
      ['a destroyed feature in red', true, [255, 0, 0]],
      ['a standing feature in blue', false, [0, 0, 255]],
    ])('draws %s', (_name, detruit, rgb) => {
      const [style] = createPresets().zombie()(featureWith({ detruit }));

      expect(style.getStroke()?.getColor()).toEqual([...rgb, 1]);
      expect(style.getStroke()?.getWidth()).toBe(2);
      expect(style.getFill()?.getColor()).toEqual([...rgb, 0.5]);
      expect((style.getImage() as Circle).getRadius()).toBe(5);
    });
  });

  describe('detruit', () => {
    it('draws a destroyed feature with a half-transparent red line 2 px wide', () => {
      const styles = createPresets().detruit()(featureWith({ detruit: true }));

      expect(styles).toHaveLength(1);
      expect(styles[0].getStroke()?.getColor()).toEqual([255, 0, 0, 0.5]);
      expect(styles[0].getStroke()?.getWidth()).toBe(2);
    });

    it('draws nothing for a standing feature', () => {
      expect(createPresets().detruit()(featureWith({ detruit: false }))).toEqual([]);
    });
  });

  describe('vivant', () => {
    it('draws a standing feature with a half-transparent blue line 2 px wide', () => {
      const styles = createPresets().vivant()(featureWith({ detruit: false }));

      expect(styles).toHaveLength(1);
      expect(styles[0].getStroke()?.getColor()).toEqual([0, 0, 255, 0.5]);
      expect(styles[0].getStroke()?.getWidth()).toBe(2);
    });

    it('draws nothing for a destroyed feature', () => {
      expect(createPresets().vivant()(featureWith({ detruit: true }))).toEqual([]);
    });
  });

  describe('combine', () => {
    it('puts together, in order, the styles of every style function', () => {
      const first = new Style({});
      const second = new Style({});
      const third = new Style({});
      const firstFn = vi.fn(() => first);
      const otherFn = vi.fn(() => [second, third]);
      const feature = featureWith();

      const styles = createPresets().combine([firstFn, otherFn])(feature, 4);

      expect(styles).toEqual([first, second, third]);
      expect(firstFn).toHaveBeenCalledWith(feature, 4);
      expect(otherFn).toHaveBeenCalledWith(feature, 4);
    });

    it('accepts a single style function', () => {
      const style = new Style({});

      expect(createPresets().combine(() => style)(featureWith(), 4)).toEqual([style]);
    });
  });

  describe('troncon_de_route', () => {
    it('draws a road with the BD TOPO style of the Géoportail', () => {
      const styleFn = createPresets().troncon_de_route({});

      const [style] = styleFn(roadWith({ importance: '1', position_par_rapport_au_sol: '0' }), 1);

      expect(style.getStroke()?.getColor()).toEqual([255, 0, 255, 1]);
      expect(style.getStroke()?.getWidth()).toBe(2);
    });

    it.each([
      ['Sens direct', '→'],
      ['Sens inverse', '←'],
    ])('shows the direction of traffic of a road in "%s"', (sens, arrow) => {
      const styleFn = createPresets().troncon_de_route({});

      const [style] = styleFn(roadWith({ importance: '1', position_par_rapport_au_sol: '0', sens_de_circulation: sens }), 1);

      expect(style.getText()?.getText()).toBe(arrow);
    });

    it('shows no direction on a road in both directions', () => {
      const styleFn = createPresets().troncon_de_route({});

      const [style] = styleFn(roadWith({ importance: '1', position_par_rapport_au_sol: '0', sens_de_circulation: 'Double sens' }), 1);

      expect(style.getText()).toBeNull();
    });

    // `options.sens || true` could never turn it off.
    it('shows no direction when the options turn it off', () => {
      const styleFn = createPresets().troncon_de_route({ sens: false });

      const [style] = styleFn(roadWith({ importance: '1', position_par_rapport_au_sol: '0', sens_de_circulation: 'Sens direct' }), 1);

      expect(style.getText()).toBeNull();
    });
  });

  describe('sens', () => {
    it('draws an arrow along the line in the direct direction', () => {
      const [style] = createPresets().sens(undefined)(roadWith({ sens_de_circulation: 'Sens direct' }));

      expect(style.getText()?.getText()).toBe('›');
      expect(style.getText()?.getRotation()).toBeCloseTo(-Math.PI / 2);
    });

    // The size was '20px', and text() adds 'px': the font '20pxpx' was refused by the canvas.
    it('writes the arrow in bold 20 px', () => {
      const [style] = createPresets().sens(undefined)(roadWith({ sens_de_circulation: 'Sens direct' }));

      expect(style.getText()?.getFont()).toBe('bold 20px Sans-serif');
    });

    it('turns the arrow back in the inverse direction', () => {
      const [style] = createPresets().sens(undefined)(roadWith({ sens_de_circulation: 'Sens inverse' }));

      expect(style.getText()?.getRotation()).toBeCloseTo(Math.PI / 2);
    });

    it('draws no arrow on a road in both directions', () => {
      const [style] = createPresets().sens(undefined)(roadWith({ sens_de_circulation: 'Double sens' }));

      expect(style.getText()).toBeNull();
    });

    it('takes the attribute, the arrow and the directions of the options', () => {
      const styleFn = createPresets().sens({ attribute: 'direction', glyph: '>', size: '14', direct: 'D', inverse: 'I' });

      const [style] = styleFn(roadWith({ direction: 'D' }));

      expect(style.getText()?.getText()).toBe('>');
    });
  });

  describe('toponyme', () => {
    it('writes the name of the feature up to a resolution of 2', () => {
      const styleFn = createPresets().toponyme(undefined);

      const [style] = styleFn(featureWith({ nom: 'Paris' }), 2);

      expect(style.getText()?.getText()).toBe('Paris');
      expect(styleFn(featureWith({ nom: 'Paris' }), 3)).toEqual([]);
    });

    it('writes the name in 12 px', () => {
      const [style] = createPresets().toponyme(undefined)(featureWith({ nom: 'Paris' }), 2);

      expect(style.getText()?.getFont()).toBe(' 12px Sans-serif');
    });

    it('writes the attribute of the options between the resolutions of the options', () => {
      const styleFn = createPresets().toponyme({ attribute: 'toponyme', minResolution: 1, maxResolution: 5 });
      const feature = featureWith({ toponyme: 'Lyon' });

      expect(styleFn(feature, 0.5)).toEqual([]);
      expect(styleFn(feature, 3)[0].getText()?.getText()).toBe('Lyon');
      expect(styleFn(feature, 6)).toEqual([]);
    });
  });

  describe('batiment', () => {
    it.each([
      ['an industrial building', { nature: 'Industriel, agricole ou commercial' }, [51, 102, 153]],
      ['a remarkable building', { nature: 'Remarquable' }, [0, 192, 0]],
      ['an undifferentiated building', { fonction: 'Indifférenciée' }, [128, 128, 128]],
      ['a sports building', { fonction: 'Sportive' }, [51, 153, 102]],
      ['a religious building', { fonction: 'Religieuse' }, [153, 102, 51]],
      ['another building', { fonction: 'Mairie' }, [153, 51, 51]],
    ])('draws %s in its color, half-transparent inside', (_name, values, rgb) => {
      const styles = createPresets().batiment(undefined)(featureWith({ ...values, etat_de_l_objet: 'En service' }));

      expect(styles).toHaveLength(1);
      expect(styles[0].getStroke()?.getColor()).toEqual([...rgb, 1]);
      expect(styles[0].getFill()?.getColor()).toEqual([...rgb, 0.5]);
      expect(styles[0].getText()).toBeNull();
    });

    it('leaves a building that is not in service empty inside', () => {
      const [style] = createPresets().batiment({})(featureWith({ nature: 'Remarquable', etat_de_l_objet: 'En projet' }));

      expect(style.getFill()?.getColor()).toEqual([0, 0, 0, 0]);
    });

    it('draws a building that is not in service with a dashed line', () => {
      const [style] = createPresets().batiment({})(featureWith({ nature: 'Remarquable', etat_de_l_objet: 'En projet' }));

      expect(style.getStroke()?.getLineDash()).toEqual([10, 5]);
    });

    it('draws nothing for a destroyed building', () => {
      expect(createPresets().batiment({})(featureWith({ detruit: true }))).toEqual([]);
    });

    it('writes the symbol of the function of the building in the symbol font when asked', () => {
      const styleFn = createPresets().batiment({ symbol: true, color: '#0000ff' });

      const [style] = styleFn(featureWith({ fonction: 'Mairie', etat_de_l_objet: 'En service' }));

      expect(style.getText()?.getText()).toBe('');
      expect(style.getText()?.getFont()).toContain('Fontawesome');
      expect(style.getText()?.getFill()?.getColor()).toBe('#0000ff');
      expect(style.getStroke()?.getColor()).toEqual([153, 51, 51, 1]);
    });

    it('writes the symbol in magenta by default', () => {
      const [style] = createPresets().batiment({ symbol: true })(featureWith({ fonction: 'Gare', etat_de_l_objet: 'En service' }));

      expect(style.getText()?.getFill()?.getColor()).toBe('magenta');
    });

    it('writes no symbol for a function without symbol', () => {
      const [style] = createPresets().batiment({ symbol: true })(featureWith({ fonction: 'Religieuse', etat_de_l_objet: 'En service' }));

      expect(style.getText()).toBeNull();
    });
  });

  describe('getSymbol', () => {
    it.each([
      ['Commerciale', ''],
      ['Sportive', ''],
      ['Mairie', ''],
      ['Gare', ''],
      ['Industrielle', ''],
      ['Religieuse', null],
    ])('gives the symbol of a building of function %s', (fonction, symbol) => {
      expect(createPresets().getSymbol(featureWith({ fonction }))).toBe(symbol);
    });
  });
});
