import { vi } from 'vitest';
import Map from 'ol/Map';
import View from 'ol/View';

/**
 * Creates an OpenLayers map for a test, centred on Paris in Web Mercator.
 * The test file must run in jsdom: start it with `// @vitest-environment jsdom`.
 */
export function createTestMap(): Map {
  // jsdom has no ResizeObserver, which the map uses to follow the size of its element.
  vi.stubGlobal('ResizeObserver', class {
    observe() {}
    unobserve() {}
    disconnect() {}
  });
  return new Map({
    view: new View({ center: [261600, 6250000], zoom: 15 }),
  });
}
