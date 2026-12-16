import { describe, expect, it } from 'vitest';
import Feature from 'ol/Feature';
import { Point } from 'ol/geom';
import { Circle, Fill, Icon, RegularShape, Stroke, Style, Text } from 'ol/style';
import type { Color } from 'ol/color';

import { StyleManager } from '@/styles/StyleManager';
import { DEFAULT_STYLE } from '@/styles/DefaultStyle';

describe('StyleManager', () => {
  describe('getDefaultMobileCoreStyle', () => {
    it('gives the default style of the library', () => {
      const manager = new StyleManager();

      expect(manager.getDefaultMobileCoreStyle()).toBe(DEFAULT_STYLE);
    });
  });

  describe('getDefaultStyle', () => {
    it('draws in half-transparent white with a thin blue outline, and points as red circles', () => {
      const manager = new StyleManager();

      const style = manager.getDefaultStyle();

      expect(style.getFill()?.getColor()).toBe('rgba(255, 255, 255, 0.5)');
      expect(style.getStroke()?.getColor()).toBe('#00f');
      expect(style.getStroke()?.getWidth()).toBe(1);
      const circle = style.getImage() as Circle;
      expect(circle.getRadius()).toBe(8);
      expect(circle.getFill()?.getColor()).toBe('rgba(255,0,0,.5)');
      expect(circle.getStroke()?.getColor()).toBe('#fff');
    });
  });

  describe('createStyleFromMobileCoreStyle', () => {
    it('uses the fill, the stroke, the circle and the text of the configuration', () => {
      const manager = new StyleManager();
      const mobileCoreStyle = {
        ...DEFAULT_STYLE,
        fill: new Fill({ color: '#ff0000' }),
        stroke: new Stroke({ color: '#000000', width: 3 }),
        circle: new Circle({ radius: 4 }),
        text: new Text({ text: 'Rue' }),
      };

      const style = manager.createStyleFromMobileCoreStyle(mobileCoreStyle);

      expect(style.getFill()).toBe(mobileCoreStyle.fill);
      expect(style.getStroke()).toBe(mobileCoreStyle.stroke);
      expect(style.getImage()).toBe(mobileCoreStyle.circle);
      expect(style.getText()).toBe(mobileCoreStyle.text);
    });
  });

  describe('createStyle', () => {
    it('builds an empty style from an empty rule', () => {
      const manager = new StyleManager();

      const style = manager.createStyle({});

      expect(style.getFill()).toBeNull();
      expect(style.getStroke()).toBeNull();
      expect(style.getImage()).toBeNull();
      expect(style.getText()).toBeNull();
    });

    it('fills with the fill color of the rule', () => {
      const manager = new StyleManager();

      expect(manager.createStyle({ fillColor: '#ff8800' }).getFill()?.getColor()).toBe('#ff8800');
    });

    it('draws a stroke with the color and the width of the rule', () => {
      const manager = new StyleManager();

      const stroke = manager.createStyle({ strokeColor: '#000000', strokeWidth: 3 }).getStroke();

      expect(stroke?.getColor()).toBe('#000000');
      expect(stroke?.getWidth()).toBe(3);
    });

    it('draws the stroke in blue when the rule gives only a width, and 1 px wide when it gives only a color', () => {
      const manager = new StyleManager();

      expect(manager.createStyle({ strokeWidth: 3 }).getStroke()?.getColor()).toBe('#00f');
      expect(manager.createStyle({ strokeColor: '#000000' }).getStroke()?.getWidth()).toBe(1);
    });

    it.each<[string, string | Color, string]>([
      ['a hex color', '#ff8800', 'rgba(255, 136, 0, 0.5)'],
      ['an rgb color', 'rgb(10, 20, 30)', 'rgba(10, 20, 30, 0.5)'],
      ['an rgba color', 'rgba(10,20,30,0.8)', 'rgba(10, 20, 30, 0.5)'],
      ['a color array', [10, 20, 30, 0.8], 'rgba(10, 20, 30, 0.5)'],
    ])('applies the opacity to %s of the fill and of the stroke', (_name, color, colorWithOpacity) => {
      const manager = new StyleManager();

      const style = manager.createStyle({ fillColor: color, strokeColor: color, opacity: 0.5 });

      expect(style.getFill()?.getColor()).toBe(colorWithOpacity);
      expect(style.getStroke()?.getColor()).toBe(colorWithOpacity);
    });

    it('keeps the color as it is with an opacity of 1', () => {
      const manager = new StyleManager();

      expect(manager.createStyle({ fillColor: '#ff8800', opacity: 1 }).getFill()?.getColor()).toBe('#ff8800');
    });

    it('writes a color array as an rgba text', () => {
      const manager = new StyleManager();

      expect(manager.createStyle({ fillColor: [10, 20, 30, 0.8] }).getFill()?.getColor()).toBe('rgba(10, 20, 30, 0.8)');
      expect(manager.createStyle({ fillColor: [10, 20, 30] }).getFill()?.getColor()).toBe('rgba(10, 20, 30, 1)');
    });

    it('draws the icon of the rule, scaled to the icon size', () => {
      const manager = new StyleManager();

      const icon = manager.createStyle({ icon: 'marker.png', iconSize: 32 }).getImage() as Icon;

      expect(icon.getSrc()).toBe('marker.png');
      expect(icon.getScale()).toBe(2);
    });

    it('draws the icon at its own size by default', () => {
      const manager = new StyleManager();

      const icon = manager.createStyle({ icon: 'marker.png' }).getImage() as Icon;

      expect(icon.getScale()).toBe(1);
    });

    it('draws a circle of the color of the rule, without outline', () => {
      const manager = new StyleManager();

      const circle = manager.createStyle({ color: '#ff0000' }).getImage() as Circle;

      expect(circle).toBeInstanceOf(Circle);
      expect(circle.getRadius()).toBe(8);
      expect(circle.getFill()?.getColor()).toBe('#ff0000');
      expect(circle.getStroke()).toBeNull();
    });

    it('draws a circle of the icon size, with the fill color and the outline of the rule', () => {
      const manager = new StyleManager();

      const circle = manager.createStyle({
        symbol: 'circle',
        fillColor: '#ff0000',
        iconSize: 12,
        strokeColor: '#000000',
        strokeWidth: 3,
      }).getImage() as Circle;

      expect(circle.getRadius()).toBe(12);
      expect(circle.getFill()?.getColor()).toBe('#ff0000');
      expect(circle.getStroke()?.getColor()).toBe('#000000');
      expect(circle.getStroke()?.getWidth()).toBe(3);
    });

    it('draws a half-transparent red circle with a 1.5 px outline by default', () => {
      const manager = new StyleManager();

      const circle = manager.createStyle({ symbol: 'circle', strokeColor: '#000000' }).getImage() as Circle;

      expect(circle.getFill()?.getColor()).toBe('rgba(255,0,0,.5)');
      expect(circle.getStroke()?.getWidth()).toBe(1.5);
    });

    it('applies the opacity to the circle', () => {
      const manager = new StyleManager();

      const circle = manager.createStyle({ color: '#ff0000', strokeColor: '#000000', opacity: 0.5 }).getImage() as Circle;

      expect(circle.getFill()?.getColor()).toBe('rgba(255, 0, 0, 0.5)');
      expect(circle.getStroke()?.getColor()).toBe('rgba(0, 0, 0, 0.5)');
    });

    it.each([
      ['square', 4, Math.PI / 4],
      ['triangle', 3, 0],
    ])('draws a %s of the icon size, with the fill color and the outline of the rule', (symbol, points, angle) => {
      const manager = new StyleManager();

      const shape = manager.createStyle({ symbol, fillColor: '#ff0000', iconSize: 10, strokeColor: '#000000' }).getImage() as RegularShape;

      expect(shape).toBeInstanceOf(RegularShape);
      expect(shape.getPoints()).toBe(points);
      expect(shape.getAngle()).toBe(angle);
      expect(shape.getRadius()).toBe(10);
      expect(shape.getFill()?.getColor()).toBe('#ff0000');
      expect(shape.getStroke()?.getColor()).toBe('#000000');
      expect(shape.getStroke()?.getWidth()).toBe(1.5);
    });

    it.each(['square', 'triangle'])('draws a half-transparent red %s without outline by default', (symbol) => {
      const manager = new StyleManager();

      const shape = manager.createStyle({ symbol }).getImage() as RegularShape;

      expect(shape.getRadius()).toBe(8);
      expect(shape.getFill()?.getColor()).toBe('rgba(255,0,0,.5)');
      expect(shape.getStroke()).toBeNull();
    });

    it('writes the label with the color and the size of the rule, outlined in black', () => {
      const manager = new StyleManager();

      const text = manager.createStyle({ label: 'Rue', labelColor: '#ff0000', labelSize: 14 }).getText();

      expect(text?.getText()).toBe('Rue');
      expect(text?.getFont()).toBe('14px Arial');
      expect(text?.getFill()?.getColor()).toBe('#ff0000');
      expect(text?.getStroke()?.getColor()).toBe('#000');
      expect(text?.getStroke()?.getWidth()).toBe(2);
    });

    it('writes the label in white 12 px by default', () => {
      const manager = new StyleManager();

      const text = manager.createStyle({ label: 'Rue' }).getText();

      expect(text?.getFont()).toBe('12px Arial');
      expect(text?.getFill()?.getColor()).toBe('#fff');
    });
  });

  describe('applyStyleToFeature', () => {
    it('gives the feature the style built from the rule', () => {
      const manager = new StyleManager();
      const feature = new Feature(new Point([2.35, 48.85]));

      manager.applyStyleToFeature(feature, { fillColor: '#ff8800' });

      const style = feature.getStyle() as Style;
      expect(style).toBeInstanceOf(Style);
      expect(style.getFill()?.getColor()).toBe('#ff8800');
    });
  });
});
