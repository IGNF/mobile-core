// @vitest-environment jsdom
import { afterEach, describe, expect, it, vi } from 'vitest';
import Collection from 'ol/Collection';
import Feature from 'ol/Feature';
import type Map from 'ol/Map';
import MapBrowserEvent from 'ol/MapBrowserEvent';
import type { Coordinate } from 'ol/coordinate';
import { Point, Polygon } from 'ol/geom';
import type { Circle, Geometry, SimpleGeometry } from 'ol/geom';
import Draw from 'ol/interaction/Draw';
import Modify, { ModifyEvent } from 'ol/interaction/Modify';
import Select, { SelectEvent } from 'ol/interaction/Select';
import Translate, { TranslateEvent } from 'ol/interaction/Translate';
import VectorLayer from 'ol/layer/Vector';
import VectorSource from 'ol/source/Vector';

import { SketchManager } from '@/report/SketchManager';
import type { InteractionMode, SketchAction, SketchManagerEventMap, SketchManagerOptions } from '@/report/SketchManager';
import { createTestMap } from '../../helpers/map';

// Coordinates in Web Mercator, around the centre of the test map.
const POINT: Coordinate = [261600, 6250000];
const OTHER_POINT: Coordinate = [261700, 6250100];
const CORNERS: Coordinate[] = [[261600, 6250000], [261700, 6250000], [261700, 6250100]];

function createSketchMap(): Map {
  const map = createTestMap();
  // The map is not rendered in the tests, so it cannot tell where a coordinate is on the screen.
  // Draw needs it to know whether a drawing is closed, and the tap selection to measure a distance.
  // Here 1 metre is 1 pixel.
  vi.spyOn(map, 'getPixelFromCoordinate').mockImplementation((coordinate) => [coordinate[0], coordinate[1]]);
  return map;
}

function createSketchManager(options: Partial<SketchManagerOptions> = {}) {
  const map = createSketchMap();
  const source = new VectorSource<Feature<Geometry>>();
  const manager = new SketchManager({ map, source, ...options });
  return { manager, map, source };
}

function addPoint(source: VectorSource<Feature<Geometry>>, coordinate: Coordinate = POINT): Feature<Point> {
  const feature = new Feature(new Point(coordinate));
  source.addFeature(feature);
  return feature;
}

function coordinatesOf(feature: Feature<Geometry>) {
  return (feature.getGeometry() as SimpleGeometry).getCoordinates();
}

// SketchManager keeps its interactions private: the tests find them on the map.
function getDraws(map: Map): Draw[] {
  return map.getInteractions().getArray().filter((interaction) => interaction instanceof Draw);
}

function getSelect(map: Map): Select {
  return map.getInteractions().getArray().find((interaction) => interaction instanceof Select)!;
}

function getModify(map: Map): Modify {
  return map.getInteractions().getArray().find((interaction) => interaction instanceof Modify)!;
}

function getTranslate(map: Map): Translate {
  return map.getInteractions().getArray().find((interaction) => interaction instanceof Translate)!;
}

function getSketchInteractions(map: Map) {
  return map.getInteractions().getArray().filter((interaction) => (
    interaction instanceof Draw
    || interaction instanceof Modify
    || interaction instanceof Select
    || interaction instanceof Translate
  ));
}

// The pointer gestures of the interactions need a rendered map, so the tests use their API and their events instead.

function drawOnMap(map: Map, coordinates: Coordinate[]) {
  const draw = getDraws(map)[0];
  draw.appendCoordinates(coordinates);
  draw.finishDrawing();
}

// What the Select interaction does when the user taps a feature.
function selectOnMap(map: Map, feature: Feature<Geometry>) {
  const select = getSelect(map);
  select.getFeatures().push(feature);
  select.dispatchEvent(new SelectEvent('select', [feature], [], undefined));
}

// What the Modify interaction does when the user drags the vertex of a point.
function dragVertex(map: Map, feature: Feature<Point>, coordinate: Coordinate) {
  const modify = getModify(map);
  const features = new Collection<Feature>([feature]);
  modify.dispatchEvent(new ModifyEvent('modifystart', features, null));
  feature.getGeometry()!.setCoordinates(coordinate);
  modify.dispatchEvent(new ModifyEvent('modifyend', features, null));
}

// What the Translate interaction does when the user drags a selected point.
function dragFeature(map: Map, feature: Feature<Point>, coordinate: Coordinate) {
  const translate = getTranslate(map);
  const features = new Collection<Feature>([feature]);
  const start = feature.getGeometry()!.getCoordinates();
  const mapEvent = new MapBrowserEvent('pointerup', map, new PointerEvent('pointerup'));
  translate.dispatchEvent(new TranslateEvent('translatestart', features, start, start, mapEvent));
  feature.getGeometry()!.setCoordinates(coordinate);
  translate.dispatchEvent(new TranslateEvent('translateend', features, coordinate, start, mapEvent));
}

function tapOnMap(map: Map, coordinate: Coordinate) {
  const event = new MapBrowserEvent('singleclick', map, new PointerEvent('pointerup'));
  // The same pixel as the one createSketchMap gives to the coordinate.
  event.pixel = [coordinate[0], coordinate[1]];
  event.coordinate = coordinate;
  map.dispatchEvent(event);
}

// The map is not rendered in the tests, so its hit detection finds nothing by itself.
// This gives it the features drawn under the tapped pixel, from the top one down, with their layer.
function showUnderTap(map: Map, hits: { feature: Feature<Geometry>; layer: VectorLayer }[]) {
  vi.spyOn(map, 'forEachFeatureAtPixel').mockImplementation((_pixel, callback) => {
    for (const hit of hits) {
      const result = callback(hit.feature, hit.layer, hit.feature.getGeometry() as SimpleGeometry);
      if (result) {
        return result;
      }
    }
    return undefined;
  });
}

function listenTo(manager: SketchManager, type: keyof SketchManagerEventMap) {
  const listener = vi.fn();
  manager.addEventListener(type, listener);
  return listener;
}

function addButton(id: string, className = ''): HTMLButtonElement {
  const button = document.createElement('button');
  button.id = id;
  button.className = className;
  document.body.append(button);
  return button;
}

describe('SketchManager', () => {
  afterEach(() => {
    document.body.replaceChildren();
  });

  describe('constructor', () => {
    it('throws without a map', () => {
      const options = { map: undefined as unknown as Map, source: new VectorSource<Feature<Geometry>>() };

      expect(() => new SketchManager(options)).toThrow('SketchManager requires a map instance');
    });

    it('throws without a vector source', () => {
      const options = { map: createSketchMap(), source: undefined as unknown as VectorSource<Feature<Geometry>> };

      expect(() => new SketchManager(options)).toThrow('SketchManager requires a vector source');
    });

    it('starts inactive, without a mode', () => {
      const onActiveChange = vi.fn();
      const { manager } = createSketchManager({ callbacks: { onActiveChange } });

      expect(manager.getActive()).toBe(false);
      expect(manager.getCurrentMode()).toBeNull();
      expect(onActiveChange).not.toHaveBeenCalled();
    });

    it('adds its select, modify and translate interactions to the map, inactive', () => {
      const { map } = createSketchManager();

      const interactions = getSketchInteractions(map);

      expect(interactions).toHaveLength(3);
      expect(interactions).toContain(getSelect(map));
      expect(interactions).toContain(getModify(map));
      expect(interactions).toContain(getTranslate(map));
      expect(interactions.every((interaction) => !interaction.getActive())).toBe(true);
    });
  });

  describe('setMode', () => {
    it.each([
      ['draw-point'],
      ['draw-linestring'],
      ['draw-polygon'],
      ['draw-circle'],
    ] as const)('puts an active Draw on the map for %s', (mode) => {
      const { manager, map } = createSketchManager();

      manager.setMode(mode);

      expect(manager.getCurrentMode()).toBe(mode);
      expect(getDraws(map)).toHaveLength(1);
      expect(getDraws(map)[0].getActive()).toBe(true);
    });

    it('turns the manager on', () => {
      const onActiveChange = vi.fn();
      const { manager } = createSketchManager({ callbacks: { onActiveChange } });

      manager.setMode('select');

      expect(manager.getActive()).toBe(true);
      expect(onActiveChange).toHaveBeenCalledTimes(1);
      expect(onActiveChange).toHaveBeenCalledWith(true);
    });

    it('announces the new mode', () => {
      const onModeChange = vi.fn();
      const { manager } = createSketchManager({ callbacks: { onModeChange } });
      const onModeEvent = listenTo(manager, 'change:mode');

      manager.setMode('select');

      expect(manager.getCurrentMode()).toBe('select');
      expect(onModeChange).toHaveBeenLastCalledWith('select');
      expect(onModeEvent).toHaveBeenLastCalledWith(expect.objectContaining({ mode: 'select' }));
    });

    // The app reads the new Draw when the mode is announced, to follow the drawing in progress.
    it('puts the Draw on the map before announcing a drawing mode', () => {
      const map = createSketchMap();
      const drawsWhenAnnounced: Draw[] = [];
      const manager = new SketchManager({
        map,
        source: new VectorSource(),
        callbacks: {
          onModeChange: (mode: InteractionMode) => {
            if (mode === 'draw-polygon') {
              drawsWhenAnnounced.push(...getDraws(map));
            }
          },
        },
      });

      manager.setMode('draw-polygon');

      expect(drawsWhenAnnounced).toHaveLength(1);
      expect(drawsWhenAnnounced[0].getActive()).toBe(true);
    });

    it('replaces the Draw of the previous drawing mode', () => {
      const { manager, map } = createSketchManager();
      manager.setMode('draw-point');
      const pointDraw = getDraws(map)[0];

      manager.setMode('draw-polygon');

      expect(getDraws(map)).toHaveLength(1);
      expect(getDraws(map)[0]).not.toBe(pointDraw);
    });

    it('removes the Draw when leaving the drawing modes', () => {
      const { manager, map } = createSketchManager();
      manager.setMode('draw-linestring');

      manager.setMode('select');

      expect(getDraws(map)).toEqual([]);
    });

    it('abandons the drawing in progress', () => {
      const onFeatureAdded = vi.fn();
      const { manager, map, source } = createSketchManager({ callbacks: { onFeatureAdded } });
      manager.setMode('draw-polygon');
      getDraws(map)[0].appendCoordinates(CORNERS);

      manager.setMode('select');

      expect(source.getFeatures()).toEqual([]);
      expect(onFeatureAdded).not.toHaveBeenCalled();
    });

    it('clears the selection', () => {
      const { manager, map, source } = createSketchManager();
      manager.setMode('select');
      selectOnMap(map, addPoint(source));

      manager.setMode('draw-point');

      expect(manager.getSelectedFeatures()).toEqual([]);
    });
  });

  describe('activateDraw', () => {
    it.each([
      ['Point', [POINT], POINT],
      ['LineString', CORNERS, CORNERS],
      ['Polygon', CORNERS, [[...CORNERS, CORNERS[0]]]],
    ] as const)('adds the drawn %s to the source', (type, coordinates, expectedCoordinates) => {
      const { manager, map } = createSketchManager();
      manager.activateDraw(type);

      drawOnMap(map, [...coordinates]);

      const [feature] = manager.getFeatures();
      expect(feature.getGeometry()!.getType()).toBe(type);
      expect(coordinatesOf(feature)).toEqual(expectedCoordinates);
    });

    it('adds the drawn circle to the source', () => {
      const { manager, map } = createSketchManager();
      manager.activateDraw('Circle');

      // Draw ends a circle by itself once it has its centre and a point of its edge.
      getDraws(map)[0].appendCoordinates([POINT, [261700, 6250000]]);

      const circle = manager.getFeatures()[0].getGeometry() as Circle;
      expect(circle.getType()).toBe('Circle');
      expect(circle.getCenter()).toEqual(POINT);
      expect(circle.getRadius()).toBe(100);
    });

    it('announces the drawn feature', () => {
      const onFeatureAdded = vi.fn();
      const { manager, map } = createSketchManager({ callbacks: { onFeatureAdded } });
      const onFeatureAddedEvent = listenTo(manager, 'featureadded');
      const onDrawEndEvent = listenTo(manager, 'drawend');
      manager.activateDraw('Point');

      drawOnMap(map, [POINT]);

      const [feature] = manager.getFeatures();
      expect(onFeatureAdded).toHaveBeenCalledWith(feature);
      expect(onFeatureAddedEvent).toHaveBeenCalledWith(expect.objectContaining({ feature }));
      expect(onDrawEndEvent).toHaveBeenCalledWith(expect.objectContaining({ feature, valid: true }));
    });
  });

  describe('activateModify', () => {
    it('activates Modify alone by default', () => {
      const { manager, map } = createSketchManager();

      manager.activateModify();

      expect(manager.getCurrentMode()).toBe('modify');
      expect(getModify(map).getActive()).toBe(true);
      expect(getSelect(map).getActive()).toBe(false);
      expect(getTranslate(map).getActive()).toBe(false);
    });

    it('also activates Select when Modify only edits the selection', () => {
      const { manager, map } = createSketchManager({ modifyInteractionScope: 'selection' });

      manager.activateModify();

      expect(getModify(map).getActive()).toBe(true);
      expect(getSelect(map).getActive()).toBe(true);
      expect(getTranslate(map).getActive()).toBe(false);
    });

    it('announces the modified feature', () => {
      const onFeatureModified = vi.fn();
      const { manager, map, source } = createSketchManager({ callbacks: { onFeatureModified } });
      const onFeatureModifiedEvent = listenTo(manager, 'featuremodified');
      const feature = addPoint(source);
      manager.activateModify();

      dragVertex(map, feature, OTHER_POINT);

      expect(onFeatureModified).toHaveBeenCalledWith(feature);
      expect(onFeatureModifiedEvent).toHaveBeenCalledWith(expect.objectContaining({ feature }));
    });
  });

  describe('activateSelect', () => {
    it('activates Select and Translate', () => {
      const { manager, map } = createSketchManager();

      manager.activateSelect();

      expect(manager.getCurrentMode()).toBe('select');
      expect(getSelect(map).getActive()).toBe(true);
      expect(getTranslate(map).getActive()).toBe(true);
      expect(getModify(map).getActive()).toBe(false);
    });

    it('announces the feature chosen by Select', () => {
      const onFeatureSelected = vi.fn();
      const { manager, map, source } = createSketchManager({ callbacks: { onFeatureSelected } });
      const onFeatureSelectedEvent = listenTo(manager, 'featureselected');
      const feature = addPoint(source);
      manager.activateSelect();

      selectOnMap(map, feature);

      expect(onFeatureSelected).toHaveBeenCalledWith(feature);
      expect(onFeatureSelectedEvent).toHaveBeenCalledWith(expect.objectContaining({ feature }));
    });

    it('announces the moved feature', () => {
      const onFeatureModified = vi.fn();
      const { manager, map, source } = createSketchManager({ callbacks: { onFeatureModified } });
      const onFeatureModifiedEvent = listenTo(manager, 'featuremodified');
      const feature = addPoint(source);
      manager.activateSelect();

      dragFeature(map, feature, OTHER_POINT);

      expect(onFeatureModified).toHaveBeenCalledWith(feature);
      expect(onFeatureModifiedEvent).toHaveBeenCalledWith(expect.objectContaining({ feature }));
    });
  });

  // With modifyInteractionScope 'selection', SketchManager chooses itself the feature tapped on the map.
  describe('tap selection', () => {
    function createTapSelection(options: Partial<SketchManagerOptions> = {}) {
      const onFeatureSelected = vi.fn();
      const sketch = createSketchManager({
        modifyInteractionScope: 'selection',
        callbacks: { onFeatureSelected },
        ...options,
      });
      sketch.manager.setMode('select');
      return { ...sketch, onFeatureSelected };
    }

    it('selects the feature found under the tap', () => {
      const { manager, map, source, onFeatureSelected } = createTapSelection();
      const feature = addPoint(source);
      showUnderTap(map, [{ feature, layer: new VectorLayer({ source }) }]);

      tapOnMap(map, POINT);

      expect(manager.getSelectedFeature()).toBe(feature);
      expect(onFeatureSelected).toHaveBeenCalledWith(feature);
    });

    it('skips the features of the layers refused by the layer filter', () => {
      const sketchLayer = new VectorLayer();
      const { manager, map } = createTapSelection({ layerFilter: (layer) => layer === sketchLayer });
      const feature = new Feature(new Point(POINT));
      showUnderTap(map, [
        { feature: new Feature(new Point(POINT)), layer: new VectorLayer() },
        { feature, layer: sketchLayer },
      ]);

      tapOnMap(map, POINT);

      expect(manager.getSelectedFeature()).toBe(feature);
    });

    it('skips the clusters', () => {
      const { manager, map } = createTapSelection();
      const cluster = new Feature({ geometry: new Point(POINT), features: [new Feature(), new Feature()] });
      const feature = new Feature(new Point(POINT));
      const layer = new VectorLayer();
      showUnderTap(map, [{ feature: cluster, layer }, { feature, layer }]);

      tapOnMap(map, POINT);

      expect(manager.getSelectedFeature()).toBe(feature);
    });

    it('selects the closest feature of the source when nothing is found under the tap', () => {
      const { manager, map, source, onFeatureSelected } = createTapSelection();
      const feature = addPoint(source, POINT);
      addPoint(source, OTHER_POINT);
      showUnderTap(map, []);

      tapOnMap(map, [POINT[0] + 5, POINT[1]]);

      expect(manager.getSelectedFeature()).toBe(feature);
      expect(onFeatureSelected).toHaveBeenCalledWith(feature);
    });

    it('selects a polygon tapped inside, far from its edges', () => {
      const { manager, map, source } = createTapSelection();
      const triangle = new Feature(new Polygon([[[261000, 6249000], [263000, 6249000], [263000, 6251000], [261000, 6249000]]]));
      source.addFeature(triangle);
      showUnderTap(map, []);

      tapOnMap(map, [262500, 6249500]);

      expect(manager.getSelectedFeature()).toBe(triangle);
    });

    it('selects nothing farther than the hit tolerance', () => {
      const { manager, map, source, onFeatureSelected } = createTapSelection();
      addPoint(source, POINT);
      showUnderTap(map, []);

      tapOnMap(map, [POINT[0] + 50, POINT[1]]);

      expect(manager.getSelectedFeature()).toBeNull();
      expect(onFeatureSelected).toHaveBeenCalledWith(null);
    });

    it('uses the hit tolerance of the options', () => {
      const { manager, map, source } = createTapSelection({ selectionHitTolerance: 60 });
      const feature = addPoint(source, POINT);
      showUnderTap(map, []);

      tapOnMap(map, [POINT[0] + 50, POINT[1]]);

      expect(manager.getSelectedFeature()).toBe(feature);
    });

    it('does not look in the source when the fallback is turned off', () => {
      const { manager, map, source } = createTapSelection({ useSourceSelectionFallback: false });
      addPoint(source, POINT);
      showUnderTap(map, []);

      tapOnMap(map, [POINT[0] + 5, POINT[1]]);

      expect(manager.getSelectedFeature()).toBeNull();
    });

    it('replaces the selection with the tapped feature, or with nothing', () => {
      const { manager, map, source, onFeatureSelected } = createTapSelection();
      const first = addPoint(source, POINT);
      const second = addPoint(source, OTHER_POINT);
      showUnderTap(map, []);

      tapOnMap(map, POINT);
      tapOnMap(map, OTHER_POINT);
      expect(manager.getSelectedFeatures()).toEqual([second]);

      tapOnMap(map, [POINT[0] - 500, POINT[1]]);
      expect(manager.getSelectedFeatures()).toEqual([]);
      expect(onFeatureSelected.mock.calls).toEqual([[first], [second], [null]]);
    });

    it('also selects in modify mode', () => {
      const { manager, map, source } = createTapSelection();
      const feature = addPoint(source);
      showUnderTap(map, []);
      manager.setMode('modify');

      tapOnMap(map, POINT);

      expect(manager.getSelectedFeature()).toBe(feature);
    });

    it('ignores the taps in the drawing modes', () => {
      const { manager, map, source, onFeatureSelected } = createTapSelection();
      addPoint(source);
      showUnderTap(map, []);
      manager.setMode('draw-point');

      tapOnMap(map, POINT);

      expect(onFeatureSelected).not.toHaveBeenCalled();
    });

    it('leaves the taps to Select with the default scope', () => {
      const onFeatureSelected = vi.fn();
      const { manager, map, source } = createSketchManager({ callbacks: { onFeatureSelected } });
      addPoint(source);
      showUnderTap(map, []);
      manager.setMode('select');

      tapOnMap(map, POINT);

      expect(onFeatureSelected).not.toHaveBeenCalled();
    });
  });

  describe('deleteSelected', () => {
    it('does nothing without a selection', () => {
      const onFeatureDeleted = vi.fn();
      const { manager, source } = createSketchManager({ callbacks: { onFeatureDeleted } });
      addPoint(source);
      manager.setMode('select');

      manager.deleteSelected();

      expect(source.getFeatures()).toHaveLength(1);
      expect(onFeatureDeleted).not.toHaveBeenCalled();
    });

    it('removes the selected feature from the source and announces it', () => {
      const onFeatureDeleted = vi.fn();
      const onFeatureSelected = vi.fn();
      const { manager, map, source } = createSketchManager({ callbacks: { onFeatureDeleted, onFeatureSelected } });
      const onFeatureDeletedEvent = listenTo(manager, 'featuredeleted');
      const feature = addPoint(source);
      manager.setMode('select');
      selectOnMap(map, feature);

      manager.deleteSelected();

      expect(source.getFeatures()).toEqual([]);
      expect(manager.getSelectedFeature()).toBeNull();
      expect(onFeatureDeleted).toHaveBeenCalledWith(feature);
      expect(onFeatureDeletedEvent).toHaveBeenCalledWith(expect.objectContaining({ feature }));
      expect(onFeatureSelected).toHaveBeenLastCalledWith(null);
    });

    it('does nothing when the selected feature is not in the source of the sketch', () => {
      const onFeatureDeleted = vi.fn();
      const { manager, map, source } = createSketchManager({ callbacks: { onFeatureDeleted } });
      const featureOfAnotherLayer = new Feature(new Point(POINT));
      manager.setMode('select');
      selectOnMap(map, featureOfAnotherLayer);

      manager.deleteSelected();

      expect(onFeatureDeleted).not.toHaveBeenCalled();
      expect(manager.canUndo()).toBe(false);
      expect(source.getFeatures()).toEqual([]);
    });
  });

  describe('undo', () => {
    it('removes the last drawn feature', () => {
      const { manager, map } = createSketchManager();
      manager.setMode('draw-polygon');
      drawOnMap(map, CORNERS);

      manager.undo();

      expect(manager.getFeatures()).toEqual([]);
    });

    it('puts back the geometry before a modification', () => {
      const { manager, map, source } = createSketchManager();
      const feature = addPoint(source, POINT);
      manager.setMode('modify');
      dragVertex(map, feature, OTHER_POINT);

      manager.undo();

      expect(coordinatesOf(feature)).toEqual(POINT);
    });

    it('puts back a moved feature where it was', () => {
      const { manager, map, source } = createSketchManager();
      const feature = addPoint(source, POINT);
      manager.setMode('select');
      dragFeature(map, feature, OTHER_POINT);

      manager.undo();

      expect(coordinatesOf(feature)).toEqual(POINT);
    });

    // A copy had no id: in the collaborative source, it was a new object to create next to the deleted one.
    it('puts back the deleted feature itself, with its id and its attributes', () => {
      const { manager, map, source } = createSketchManager();
      const feature = addPoint(source, POINT);
      feature.setId('TRONROUT0001');
      feature.set('nature', 'Route');
      manager.setMode('select');
      selectOnMap(map, feature);
      manager.deleteSelected();

      manager.undo();

      expect(source.getFeatures()).toHaveLength(1);
      expect(source.getFeatures()[0]).toBe(feature);
      expect(feature.getId()).toBe('TRONROUT0001');
      expect(feature.get('nature')).toBe('Route');
    });

    it('undoes a deletion then the drawing before it, down to an empty sketch', () => {
      const { manager, map } = createSketchManager();
      manager.setMode('draw-point');
      drawOnMap(map, [POINT]);
      const [feature] = manager.getFeatures();
      manager.setMode('select');
      selectOnMap(map, feature);
      manager.deleteSelected();

      manager.undo();
      manager.undo();

      expect(manager.getFeatures()).toEqual([]);
    });

    it('unselects the drawn feature it removes', () => {
      const onFeatureSelected = vi.fn();
      const onFeatureDeleted = vi.fn();
      const { manager, map } = createSketchManager({ callbacks: { onFeatureSelected, onFeatureDeleted } });
      manager.setMode('draw-point');
      drawOnMap(map, [POINT]);
      const [feature] = manager.getFeatures();
      manager.setMode('select');
      selectOnMap(map, feature);

      manager.undo();
      manager.deleteSelected();

      expect(manager.getSelectedFeature()).toBeNull();
      expect(onFeatureSelected).toHaveBeenLastCalledWith(null);
      expect(onFeatureDeleted).not.toHaveBeenCalled();
    });

    it('undoes the actions from the last one to the first one', () => {
      const { manager, map } = createSketchManager();
      manager.setMode('draw-point');
      drawOnMap(map, [POINT]);
      const [feature] = manager.getFeatures() as Feature<Point>[];
      manager.setMode('modify');
      dragVertex(map, feature, OTHER_POINT);

      manager.undo();
      expect(manager.getFeatures()).toEqual([feature]);
      expect(coordinatesOf(feature)).toEqual(POINT);

      manager.undo();
      expect(manager.getFeatures()).toEqual([]);
    });

    it('does nothing when undo is turned off', () => {
      const { manager, map } = createSketchManager({ enableUndo: false });
      manager.setMode('draw-point');
      drawOnMap(map, [POINT]);

      manager.undo();

      expect(manager.getFeatures()).toHaveLength(1);
    });

    it('forgets the oldest actions beyond the maximum', () => {
      const { manager, map } = createSketchManager({ maxUndoStackSize: 2 });
      manager.setMode('draw-point');
      drawOnMap(map, [POINT]);
      const [first] = manager.getFeatures();
      drawOnMap(map, [OTHER_POINT]);
      drawOnMap(map, [CORNERS[1]]);

      manager.undo();
      manager.undo();
      manager.undo();

      expect(manager.getFeatures()).toEqual([first]);
    });
  });

  describe('canUndo', () => {
    it('tells whether there is an action to undo', () => {
      const { manager, map } = createSketchManager();
      expect(manager.canUndo()).toBe(false);

      manager.setMode('draw-point');
      drawOnMap(map, [POINT]);
      expect(manager.canUndo()).toBe(true);

      manager.undo();
      expect(manager.canUndo()).toBe(false);
    });

    it('is always false when undo is turned off', () => {
      const { manager, map } = createSketchManager({ enableUndo: false });
      manager.setMode('draw-point');

      drawOnMap(map, [POINT]);

      expect(manager.canUndo()).toBe(false);
    });
  });

  describe('clearUndoStack', () => {
    it('forgets the actions to undo', () => {
      const { manager, map } = createSketchManager();
      manager.setMode('draw-point');
      drawOnMap(map, [POINT]);

      manager.clearUndoStack();
      manager.undo();

      expect(manager.canUndo()).toBe(false);
      expect(manager.getFeatures()).toHaveLength(1);
    });
  });

  describe('setActive', () => {
    it('announces a change of state once', () => {
      const onActiveChange = vi.fn();
      const { manager } = createSketchManager({ callbacks: { onActiveChange } });
      const onActiveEvent = listenTo(manager, 'change:active');

      manager.setActive(true);
      manager.setActive(true);

      expect(manager.getActive()).toBe(true);
      expect(onActiveChange).toHaveBeenCalledTimes(1);
      expect(onActiveChange).toHaveBeenCalledWith(true);
      expect(onActiveEvent).toHaveBeenCalledTimes(1);
      expect(onActiveEvent).toHaveBeenCalledWith(expect.objectContaining({ active: true }));
    });

    it('turns every interaction off and leaves the mode when the manager is turned off', () => {
      const onActiveChange = vi.fn();
      const { manager, map } = createSketchManager({ callbacks: { onActiveChange } });
      manager.setMode('draw-linestring');

      manager.setActive(false);

      expect(manager.getActive()).toBe(false);
      expect(manager.getCurrentMode()).toBeNull();
      expect(getDraws(map)).toEqual([]);
      expect(getSketchInteractions(map).every((interaction) => !interaction.getActive())).toBe(true);
      expect(onActiveChange).toHaveBeenLastCalledWith(false);
    });
  });

  describe('deactivateAll', () => {
    it('turns every interaction off and leaves the mode', () => {
      const onModeChange = vi.fn();
      const { manager, map } = createSketchManager({ callbacks: { onModeChange } });
      manager.setMode('draw-polygon');

      manager.deactivateAll();

      expect(manager.getCurrentMode()).toBeNull();
      expect(getDraws(map)).toEqual([]);
      expect(getSketchInteractions(map).every((interaction) => !interaction.getActive())).toBe(true);
      expect(onModeChange).toHaveBeenLastCalledWith(null);
    });
  });

  describe('triggerAction', () => {
    it.each([
      ['drawPoint', 'draw-point'],
      ['drawLine', 'draw-linestring'],
      ['drawPolygon', 'draw-polygon'],
      ['drawCircle', 'draw-circle'],
      ['modify', 'modify'],
      ['select', 'select'],
    ] as const)('%s turns the manager on in the mode %s', (action, mode) => {
      const { manager } = createSketchManager();

      manager.triggerAction(action);

      expect(manager.getActive()).toBe(true);
      expect(manager.getCurrentMode()).toBe(mode);
    });

    it('back calls onBack and turns the manager off', () => {
      const onBack = vi.fn();
      const { manager } = createSketchManager({ callbacks: { onBack } });
      manager.setMode('select');

      manager.triggerAction('back');

      expect(onBack).toHaveBeenCalledTimes(1);
      expect(manager.getActive()).toBe(false);
      expect(manager.getCurrentMode()).toBeNull();
    });

    it('back leaves an inactive manager off', () => {
      const onActiveChange = vi.fn();
      const { manager } = createSketchManager({ callbacks: { onActiveChange } });

      manager.triggerAction('back');

      expect(onActiveChange).not.toHaveBeenCalled();
    });

    it('delete removes the selected feature', () => {
      const { manager, map, source } = createSketchManager();
      const feature = addPoint(source);
      manager.setMode('select');
      selectOnMap(map, feature);

      manager.triggerAction('delete');

      expect(source.getFeatures()).toEqual([]);
    });

    it('undo undoes the last action', () => {
      const { manager, map } = createSketchManager();
      manager.setMode('draw-point');
      drawOnMap(map, [POINT]);

      manager.triggerAction('undo');

      expect(manager.getFeatures()).toEqual([]);
    });

    it('warns about an unknown action', () => {
      const warn = vi.spyOn(console, 'warn').mockImplementation(() => {});
      const { manager } = createSketchManager();

      manager.triggerAction('zoom' as SketchAction);

      expect(warn).toHaveBeenCalledWith('Unknown action: zoom');
    });
  });

  describe('getSelectedFeature', () => {
    it('returns null without a selection', () => {
      const { manager } = createSketchManager();

      expect(manager.getSelectedFeature()).toBeNull();
    });

    it('returns the first selected feature', () => {
      const { manager, map, source } = createSketchManager();
      const first = addPoint(source, POINT);
      const second = addPoint(source, OTHER_POINT);
      getSelect(map).getFeatures().extend([first, second]);

      expect(manager.getSelectedFeature()).toBe(first);
    });
  });

  describe('getSelectedFeatures', () => {
    it('returns every selected feature', () => {
      const { manager, map, source } = createSketchManager();
      const first = addPoint(source, POINT);
      const second = addPoint(source, OTHER_POINT);
      getSelect(map).getFeatures().extend([first, second]);

      expect(manager.getSelectedFeatures()).toEqual([first, second]);
    });
  });

  describe('clearSelection', () => {
    it('empties the selection and announces it', () => {
      const onFeatureSelected = vi.fn();
      const { manager, map, source } = createSketchManager({ callbacks: { onFeatureSelected } });
      manager.setMode('select');
      selectOnMap(map, addPoint(source));

      manager.clearSelection();

      expect(manager.getSelectedFeatures()).toEqual([]);
      expect(onFeatureSelected).toHaveBeenLastCalledWith(null);
    });
  });

  describe('getFeatures', () => {
    it('returns the features of the source', () => {
      const { manager, source } = createSketchManager();
      const first = addPoint(source, POINT);
      const second = addPoint(source, OTHER_POINT);

      expect(manager.getFeatures()).toHaveLength(2);
      expect(manager.getFeatures()).toEqual(expect.arrayContaining([first, second]));
    });
  });

  describe('bindUIElements', () => {
    it.each([
      ['drawPoint', 'draw-point'],
      ['drawLine', 'draw-linestring'],
      ['drawPolygon', 'draw-polygon'],
      ['drawCircle', 'draw-circle'],
      ['modify', 'modify'],
      ['select', 'select'],
    ] as const)('activates the mode of the %s button when it is clicked', (button, mode) => {
      const element = addButton('sketch-button');
      const { manager } = createSketchManager({ buttons: { [button]: '#sketch-button' } });

      element.click();

      expect(manager.getCurrentMode()).toBe(mode);
    });

    it('calls onBack when the back button is clicked', () => {
      const back = addButton('back');
      const onBack = vi.fn();
      createSketchManager({ buttons: { back: '#back' }, callbacks: { onBack } });

      back.click();

      expect(onBack).toHaveBeenCalledTimes(1);
    });

    it('deletes the selection and undoes with their buttons', () => {
      const deleteButton = addButton('delete');
      const undoButton = addButton('undo');
      const { manager, map, source } = createSketchManager({ buttons: { delete: '#delete', undo: '#undo' } });
      const feature = addPoint(source);
      manager.setMode('select');
      selectOnMap(map, feature);

      deleteButton.click();
      expect(source.getFeatures()).toEqual([]);

      undoButton.click();
      expect(source.getFeatures()).toHaveLength(1);
    });

    it('binds every element matching the selector', () => {
      addButton('toolbar-point', 'draw-point');
      const bottomButton = addButton('bottom-point', 'draw-point');
      const { manager } = createSketchManager({ buttons: { drawPoint: '.draw-point' } });

      bottomButton.click();

      expect(manager.getCurrentMode()).toBe('draw-point');
    });

    it('binds nothing before it is called when autoBindUI is false', () => {
      const button = addButton('draw-point');
      const { manager } = createSketchManager({ buttons: { drawPoint: '#draw-point' }, autoBindUI: false });

      button.click();
      expect(manager.getCurrentMode()).toBeNull();

      manager.bindUIElements();
      button.click();
      expect(manager.getCurrentMode()).toBe('draw-point');
    });

    it('binds each button once when it is called again', () => {
      const back = addButton('back');
      const onBack = vi.fn();
      const { manager } = createSketchManager({ buttons: { back: '#back' }, callbacks: { onBack } });

      manager.bindUIElements();
      back.click();

      expect(onBack).toHaveBeenCalledTimes(1);
    });
  });

  describe('updateButtons', () => {
    it('moves an action to its new button and keeps the other buttons', () => {
      const back = addButton('back');
      const oldButton = addButton('old-point');
      const newButton = addButton('new-point');
      const onBack = vi.fn();
      const { manager } = createSketchManager({
        buttons: { back: '#back', drawPoint: '#old-point' },
        callbacks: { onBack },
      });

      manager.updateButtons({ drawPoint: '#new-point' });

      oldButton.click();
      expect(manager.getCurrentMode()).toBeNull();
      newButton.click();
      expect(manager.getCurrentMode()).toBe('draw-point');
      back.click();
      expect(onBack).toHaveBeenCalledTimes(1);
    });
  });

  describe('destroy', () => {
    it('removes its interactions from the map', () => {
      const { manager, map } = createSketchManager();
      manager.setMode('draw-polygon');

      manager.destroy();

      expect(getSketchInteractions(map)).toEqual([]);
    });

    it('turns the manager off', () => {
      const onActiveChange = vi.fn();
      const { manager } = createSketchManager({ callbacks: { onActiveChange } });
      manager.setMode('select');

      manager.destroy();

      expect(manager.getActive()).toBe(false);
      expect(onActiveChange).toHaveBeenLastCalledWith(false);
    });

    it('stops listening to the buttons', () => {
      const back = addButton('back');
      const onBack = vi.fn();
      const { manager } = createSketchManager({ buttons: { back: '#back' }, callbacks: { onBack } });

      manager.destroy();
      back.click();

      expect(onBack).not.toHaveBeenCalled();
    });

    it('stops listening to the map and to its interactions', () => {
      const onFeatureModified = vi.fn();
      const { manager, map, source } = createSketchManager({
        modifyInteractionScope: 'selection',
        callbacks: { onFeatureModified },
      });
      const feature = addPoint(source);
      manager.setMode('modify');
      const modify = getModify(map);

      manager.destroy();
      const features = new Collection<Feature>([feature]);
      modify.dispatchEvent(new ModifyEvent('modifystart', features, null));
      modify.dispatchEvent(new ModifyEvent('modifyend', features, null));

      expect(map.hasListener('singleclick')).toBe(false);
      expect(onFeatureModified).not.toHaveBeenCalled();
    });

    it('forgets the actions to undo', () => {
      const { manager, map } = createSketchManager();
      manager.setMode('draw-point');
      drawOnMap(map, [POINT]);

      manager.destroy();

      expect(manager.canUndo()).toBe(false);
    });
  });
});
