import { vi } from 'vitest';

import type { Geoservice } from '@/collaborative/types';

export const SERVICE_URL = 'https://data.geopf.fr/wfs/ows';

export function geoserviceWith(values: Partial<Geoservice>): Geoservice {
  return {
    id: 1,
    title: 'Communes',
    url: SERVICE_URL,
    type: 'WFS',
    layers: 'BDTOPO_V3:commune',
    ...values,
  };
}

/**
 * Replaces fetch for the test: `respond` builds the answer to each request from its URL.
 * Returns the mock, to read the requests sent.
 */
export function stubFetch(respond: (url: URL, init?: RequestInit) => Response | Promise<Response>) {
  const fetchMock = vi.fn(async (url: string, init?: RequestInit) => respond(new URL(url), init));
  vi.stubGlobal('fetch', fetchMock);
  return fetchMock;
}

/** The URL of a request sent through the mock returned by stubFetch (the first one by default). */
export function requestedUrl(fetchMock: ReturnType<typeof stubFetch>, index = 0): URL {
  return new URL(fetchMock.mock.calls[index][0]);
}

/** The headers of a request sent through the mock returned by stubFetch (the first one by default). */
export function requestedHeaders(fetchMock: ReturnType<typeof stubFetch>, index = 0): Record<string, string> {
  return fetchMock.mock.calls[index][1]?.headers as Record<string, string>;
}

/** A GeoJSON point feature, with its coordinates in WGS84. */
export function pointFeature(id: string | number, coordinates: [number, number], properties: Record<string, unknown> = {}) {
  return { type: 'Feature', id, geometry: { type: 'Point', coordinates }, properties };
}

export function featureCollection(...features: object[]): Response {
  return new Response(JSON.stringify({ type: 'FeatureCollection', features }));
}

/** The answer of a WFS service that refuses a request. */
export function exceptionReport(message: string, status = 400): Response {
  const xml = `<?xml version="1.0" encoding="UTF-8"?>
<ows:ExceptionReport xmlns:ows="http://www.opengis.net/ows/1.1" version="2.0.0">
  <ows:Exception exceptionCode="InvalidParameterValue">
    <ows:ExceptionText>${message}</ows:ExceptionText>
  </ows:Exception>
</ows:ExceptionReport>`;
  return new Response(xml, { status });
}
