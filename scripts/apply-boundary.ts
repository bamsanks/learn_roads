import fs from 'node:fs';
import path from 'node:path';
import * as turf from '@turf/turf';
import type { Feature, FeatureCollection, MultiPolygon, Polygon, Position } from 'geojson';

const ROOT = process.cwd();
const USER_POLY_PATH = path.join(ROOT, 'independent_area_poly.json');
const BOUNDARY_PATH = path.join(ROOT, 'data/source/boundary.geojson');
const DRAFT_BACKUP_PATH = path.join(ROOT, 'data/source/draft-v1-boundary.geojson');
const PUBLIC_DRAFT_PATH = path.join(ROOT, 'public/data/draft-v1-boundary.geojson');
const AREAS_PATH = path.join(ROOT, 'data/source/areas.geojson');

function roundRing(ring: Position[]): [number, number][] {
  return ring.map(([lng, lat]) => [Math.round(lng * 1e5) / 1e5, Math.round(lat * 1e5) / 1e5]);
}

function main() {
  // 1. Preserve original AI draft for visual comparison
  if (!fs.existsSync(DRAFT_BACKUP_PATH) && fs.existsSync(BOUNDARY_PATH)) {
    const oldDraft = fs.readFileSync(BOUNDARY_PATH, 'utf8');
    fs.writeFileSync(DRAFT_BACKUP_PATH, oldDraft);
    fs.mkdirSync(path.dirname(PUBLIC_DRAFT_PATH), { recursive: true });
    fs.writeFileSync(PUBLIC_DRAFT_PATH, oldDraft);
    console.log('Backed up original AI draft boundary.');
  }

  // 2. Promote independent_area_poly.json -> data/source/boundary.geojson
  const userFC = JSON.parse(fs.readFileSync(USER_POLY_PATH, 'utf8')) as FeatureCollection<Polygon>;
  const userPoly = userFC.features[0];
  const cleanBoundary: FeatureCollection<Polygon> = {
    type: 'FeatureCollection',
    features: [
      {
        type: 'Feature',
        properties: {
          name: 'Bristol Study Boundary (User Drawn)',
          source: 'independent_area_poly.json',
          description:
            'User-drawn Bristol boundary following perimeter main roads (Portway, Upper Belgrave Rd, Kellaway Ave, Muller Rd, Fishponds Rd, Whitehall Rd, Church Rd, Feeder Rd, Bath Rd, Wells Rd, St John\'s Lane, Parson St, Winterstoke Rd).',
        },
        geometry: {
          type: 'Polygon',
          coordinates: userPoly.geometry.coordinates.map(roundRing),
        },
      },
    ],
  };
  fs.writeFileSync(BOUNDARY_PATH, JSON.stringify(cleanBoundary, null, 2));
  console.log('Updated data/source/boundary.geojson from independent_area_poly.json');

  // 3. Re-align areas.geojson to the new boundary cleanly
  // Expand outer border areas slightly first so user extensions (e.g. Redland north, Eastville, Bedminster south) are covered, then intersect cleanly with boundary!
  const areasFC = JSON.parse(fs.readFileSync(AREAS_PATH, 'utf8')) as FeatureCollection<Polygon>;
  const boundaryFeat = cleanBoundary.features[0];

  // Build Voronoi-like coverage of any leftover slivers outside existing areas,
  // or cleanly expand outer edges of border areas and subtract inner areas.
  // Simpler & super clean: first intersect each area with the new boundary;
  // then find uncovered fragments (difference(boundary, union(areas))) and assign each fragment to the nearest border area!
  const clippedAreas: Array<{
    props: Record<string, unknown>;
    geom: Feature<Polygon | MultiPolygon>;
  }> = [];

  for (const area of areasFC.features) {
    const clipped = turf.intersect(turf.featureCollection([area, boundaryFeat]));
    if (clipped) {
      clippedAreas.push({
        props: area.properties ?? {},
        geom: clipped as Feature<Polygon | MultiPolygon>,
      });
    }
  }

  // Find uncovered pieces inside boundaryFeat not covered by clippedAreas
  let uncovered: Feature<Polygon | MultiPolygon> | null = boundaryFeat;
  for (const ca of clippedAreas) {
    if (!uncovered) break;
    uncovered = turf.difference(turf.featureCollection([uncovered, ca.geom])) as Feature<
      Polygon | MultiPolygon
    > | null;
  }

  if (uncovered) {
    const pieces: Feature<Polygon>[] =
      uncovered.geometry.type === 'Polygon'
        ? [uncovered as Feature<Polygon>]
        : uncovered.geometry.coordinates.map((coords) => turf.polygon(coords));

    console.log(`Absorbing ${pieces.length} outer extension pieces into adjacent neighbourhoods...`);
    for (const piece of pieces) {
      if (turf.area(piece) < 500) continue; // ignore microscopic slivers (< 500 m2)
      const pt = turf.centerOfMass(piece);
      let bestIdx = 0;
      let bestDist = Infinity;
      for (let i = 0; i < clippedAreas.length; i++) {
        const c = turf.centerOfMass(clippedAreas[i].geom);
        const d = turf.distance(pt, c);
        if (d < bestDist) {
          bestDist = d;
          bestIdx = i;
        }
      }
      const merged = turf.union(turf.featureCollection([clippedAreas[bestIdx].geom, piece]));
      if (merged) {
        clippedAreas[bestIdx].geom = merged as Feature<Polygon | MultiPolygon>;
      }
    }
  }

  // Convert back to clean Polygon features (taking largest polygon if tiny disconnected sliver occurred)
  const finalAreaFeatures: Feature<Polygon>[] = clippedAreas.map(({ props, geom }) => {
    let coords: Position[][];
    if (geom.geometry.type === 'Polygon') {
      coords = geom.geometry.coordinates;
    } else {
      // Pick largest polygon part
      let bestPoly = geom.geometry.coordinates[0];
      let bestArea = 0;
      for (const polyCoords of geom.geometry.coordinates) {
        const a = turf.area(turf.polygon(polyCoords));
        if (a > bestArea) {
          bestArea = a;
          bestPoly = polyCoords;
        }
      }
      coords = bestPoly;
    }

    return {
      type: 'Feature',
      properties: props,
      geometry: {
        type: 'Polygon',
        coordinates: coords.map(roundRing),
      },
    };
  });

  const outAreas: FeatureCollection<Polygon> = {
    type: 'FeatureCollection',
    features: finalAreaFeatures,
  };
  fs.writeFileSync(AREAS_PATH, JSON.stringify(outAreas, null, 2));
  console.log(`Aligned ${finalAreaFeatures.length} neighbourhood polygons in data/source/areas.geojson`);
}

main();
