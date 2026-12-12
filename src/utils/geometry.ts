import type { Road } from '../types';

export function pointInRing(pt: [number, number], ring: [number, number][]): boolean {
  const [x, y] = pt;
  let inside = false;
  for (let i = 0, j = ring.length - 1; i < ring.length; j = i++) {
    const [xi, yi] = ring[i];
    const [xj, yj] = ring[j];
    const intersect = yi > y !== yj > y && x < ((xj - xi) * (y - yi)) / (yj - yi + 1e-12) + xi;
    if (intersect) inside = !inside;
  }
  return inside;
}

export function pointInPolygonCoords(
  pt: [number, number],
  polygonCoords: [number, number][][]
): boolean {
  if (!polygonCoords.length) return false;
  if (!pointInRing(pt, polygonCoords[0])) return false;
  // Check holes
  for (let i = 1; i < polygonCoords.length; i++) {
    if (pointInRing(pt, polygonCoords[i])) return false;
  }
  return true;
}

export interface ParsedCustomBoundary {
  name: string;
  polygons: [number, number][][][]; // array of Polygon coordinates
  featureCollection: GeoJSON.FeatureCollection;
}

/**
 * Accepts a GeoJSON FeatureCollection, Feature, Polygon, or MultiPolygon (e.g. copied straight from geojson.io)
 */
export function parseCustomGeoJson(raw: string): ParsedCustomBoundary {
  const obj = JSON.parse(raw);
  const polygons: [number, number][][][] = [];
  const features: GeoJSON.Feature[] = [];

  const collectGeometry = (geom: GeoJSON.Geometry | null | undefined, props?: Record<string, unknown>) => {
    if (!geom) return;
    if (geom.type === 'Polygon') {
      polygons.push(geom.coordinates as [number, number][][]);
      features.push({ type: 'Feature', properties: props ?? {}, geometry: geom });
    } else if (geom.type === 'MultiPolygon') {
      for (const poly of geom.coordinates) {
        polygons.push(poly as [number, number][][]);
      }
      features.push({ type: 'Feature', properties: props ?? {}, geometry: geom });
    } else if (geom.type === 'GeometryCollection') {
      for (const g of geom.geometries) collectGeometry(g, props);
    }
  };

  if (obj.type === 'FeatureCollection' && Array.isArray(obj.features)) {
    for (const f of obj.features) {
      collectGeometry(f.geometry, f.properties);
    }
  } else if (obj.type === 'Feature') {
    collectGeometry(obj.geometry, obj.properties);
  } else if (obj.type === 'Polygon' || obj.type === 'MultiPolygon') {
    collectGeometry(obj);
  }

  if (polygons.length === 0) {
    throw new Error('No Polygon or MultiPolygon found in GeoJSON.');
  }

  return {
    name: obj.properties?.name || obj.features?.[0]?.properties?.name || 'Your Custom Boundary',
    polygons,
    featureCollection: {
      type: 'FeatureCollection',
      features,
    },
  };
}

export function roadInsidePolygons(road: Road, polygons: [number, number][][][]): boolean {
  for (const poly of polygons) {
    if (pointInPolygonCoords(road.center, poly)) return true;
  }
  return false;
}
