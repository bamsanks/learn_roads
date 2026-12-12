import fs from 'node:fs';
import path from 'node:path';
import * as turf from '@turf/turf';
import type { Feature, Polygon, Position } from 'geojson';
import type { Area, BristolDataset, RegionName, Road, RoadTier } from '../src/types';

const ROOT = process.cwd();
const BOUNDARY_PATH = path.join(ROOT, 'data/source/boundary.geojson');
const AREAS_PATH = path.join(ROOT, 'data/source/areas.geojson');
const RAW_OSM_PATH = path.join(ROOT, 'data/cache/bristol-osm-raw.json');
const OUTPUT_PATH = path.join(ROOT, 'public/data/bristol-roads.json');

interface OsmWay {
  type: 'way';
  id: number;
  tags?: Record<string, string>;
  geometry?: Array<{ lat: number; lon: number }>;
}

const HIGHWAY_PRIORITY: Record<string, number> = {
  trunk: 10,
  primary: 9,
  secondary: 8,
  tertiary: 7,
  unclassified: 5,
  residential: 4,
  living_street: 3,
  pedestrian: 2,
  steps: 1,
  footway: 1,
  cycleway: 1,
  path: 1,
};

const MINOR_SUFFIX_RE = /\b(close|mews|court|yard|passage|alley|steps|cottages|buildings|gardens)\b/i;

function roundCoord(c: [number, number]): [number, number] {
  return [Math.round(c[0] * 1e5) / 1e5, Math.round(c[1] * 1e5) / 1e5];
}

function normalizeNameKey(name: string): string {
  return name
    .toLowerCase()
    .replace(/['’`]/g, '')
    .replace(/&/g, ' and ')
    .replace(/[^a-z0-9\s]/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();
}

function slugify(s: string): string {
  return normalizeNameKey(s).replace(/\s+/g, '-');
}

function haversineMeters(a: [number, number], b: [number, number]): number {
  const R = 6371000;
  const toRad = (deg: number) => (deg * Math.PI) / 180;
  const dLat = toRad(b[1] - a[1]);
  const dLng = toRad(b[0] - a[0]);
  const lat1 = toRad(a[1]);
  const lat2 = toRad(b[1]);
  const h =
    Math.sin(dLat / 2) ** 2 + Math.cos(lat1) * Math.cos(lat2) * Math.sin(dLng / 2) ** 2;
  return 2 * R * Math.asin(Math.min(1, Math.sqrt(h)));
}

function polylineLengthMeters(coords: [number, number][]): number {
  let total = 0;
  for (let i = 0; i < coords.length - 1; i++) {
    total += haversineMeters(coords[i], coords[i + 1]);
  }
  return total;
}

/**
 * Clips a polyline to runs of points inside the boundary polygon (keeping immediate border connectors).
 */
function clipPolylineToPolygon(
  coords: [number, number][],
  polygon: Feature<Polygon>
): [number, number][][] {
  const inside = coords.map((pt) => turf.booleanPointInPolygon(turf.point(pt), polygon));
  if (inside.every((v) => v)) return [coords];
  if (inside.every((v) => !v)) {
    // Edge case: long straight segment crossing polygon without vertices inside
    const line = turf.lineString(coords);
    if (!turf.booleanIntersects(line, polygon)) return [];
    // Densify and re-check
    const lenKm = turf.length(line, { units: 'kilometers' });
    const steps = Math.max(4, Math.ceil(lenKm * 25));
    const sampled: [number, number][] = [];
    for (let i = 0; i <= steps; i++) {
      const pt = turf.along(line, (lenKm * i) / steps, { units: 'kilometers' });
      sampled.push(pt.geometry.coordinates as [number, number]);
    }
    return clipPolylineToPolygon(sampled, polygon);
  }

  const runs: [number, number][][] = [];
  let current: [number, number][] = [];

  for (let i = 0; i < coords.length; i++) {
    const keep = inside[i] || (i > 0 && inside[i - 1]) || (i < coords.length - 1 && inside[i + 1]);
    if (keep) {
      current.push(coords[i]);
    } else if (current.length >= 2) {
      runs.push(current);
      current = [];
    } else {
      current = [];
    }
  }
  if (current.length >= 2) runs.push(current);
  return runs;
}

/**
 * Merges consecutive segments that share endpoints into cleaner longer polylines.
 */
function simplifyMultiLine(lines: [number, number][][]): [number, number][][] {
  return lines
    .filter((l) => l.length >= 2)
    .map((line) => {
      // Remove near-duplicate consecutive vertices (< 3m)
      const out: [number, number][] = [roundCoord(line[0])];
      for (let i = 1; i < line.length; i++) {
        const pt = roundCoord(line[i]);
        const prev = out[out.length - 1];
        if (i === line.length - 1 || haversineMeters(prev, pt) >= 3) {
          out.push(pt);
        }
      }
      return out.length >= 2 ? out : [roundCoord(line[0]), roundCoord(line[line.length - 1])];
    });
}

function minDistanceBetweenLines(a: [number, number][], b: [number, number][]): number {
  let minD = Infinity;
  for (const pa of a) {
    for (const pb of b) {
      // Fast rough degree precheck (~180m)
      if (Math.abs(pa[0] - pb[0]) > 0.0025 || Math.abs(pa[1] - pb[1]) > 0.0018) continue;
      const d = haversineMeters(pa, pb);
      if (d < minD) {
        minD = d;
        if (minD < 15) return minD;
      }
    }
  }
  return minD;
}

interface Segment {
  name: string;
  highway: string;
  ref?: string;
  isBridge: boolean;
  isPedestrian: boolean;
  coords: [number, number][];
}

function main() {
  if (!fs.existsSync(RAW_OSM_PATH)) {
    throw new Error('Missing raw OSM cache. Run `npm run data:fetch` first.');
  }

  const boundaryFC = JSON.parse(fs.readFileSync(BOUNDARY_PATH, 'utf-8'));
  const boundaryFeature: Feature<Polygon> = boundaryFC.features[0];
  // Outward 85m buffer for perimeter main roads (trunk/primary/secondary/tertiary & bridges)
  // so roads traced loosely along the boundary edge are included cleanly and continuously.
  const mainRoadBoundary = turf.buffer(boundaryFeature, 0.085, {
    units: 'kilometers',
  }) as Feature<Polygon>;
  const areasFC = JSON.parse(fs.readFileSync(AREAS_PATH, 'utf-8'));
  const rawOsm = JSON.parse(fs.readFileSync(RAW_OSM_PATH, 'utf-8'));

  const areaFeatures: Array<{
    id: string;
    name: string;
    region: RegionName;
    color: string;
    feature: Feature<Polygon>;
    center: [number, number];
    bbox: [number, number, number, number];
  }> = areasFC.features.map((f: Feature<Polygon>) => {
    const props = f.properties as { id: string; name: string; region: RegionName; color: string };
    const centroid = turf.centerOfMass(f).geometry.coordinates as [number, number];
    const bbox = turf.bbox(f) as [number, number, number, number];
    return {
      id: props.id,
      name: props.name,
      region: props.region,
      color: props.color,
      feature: f,
      center: roundCoord(centroid),
      bbox: [
        Math.round(bbox[0] * 1e5) / 1e5,
        Math.round(bbox[1] * 1e5) / 1e5,
        Math.round(bbox[2] * 1e5) / 1e5,
        Math.round(bbox[3] * 1e5) / 1e5,
      ],
    };
  });

  console.log(`Processing ${rawOsm.elements.length} raw OSM ways...`);

  const groupedByName = new Map<string, Segment[]>();
  const ignoredNames = new Set(['unnamed', 'service road', 'access road', 'private road']);

  for (const el of rawOsm.elements as OsmWay[]) {
    if (el.type !== 'way' || !el.tags?.name || !el.geometry || el.geometry.length < 2) continue;
    const rawName = el.tags.name.trim();
    const key = normalizeNameKey(rawName);
    if (!key || key.length < 2 || ignoredNames.has(key)) continue;

    // Exclude non-bridge cycle/footways that somehow slipped through
    const highway = el.tags.highway || 'unclassified';
    const isBridge =
      Boolean(el.tags.bridge && el.tags.bridge !== 'no') ||
      /\bbridge\b/i.test(rawName);
    const isPedestrian = ['pedestrian', 'steps', 'footway', 'cycleway', 'path'].includes(highway);

    if (['footway', 'cycleway', 'path'].includes(highway) && !isBridge) continue;

    const coords: [number, number][] = el.geometry.map((pt) => [pt.lon, pt.lat]);
    const isPerimeterEligible =
      ['trunk', 'primary', 'secondary', 'tertiary'].includes(highway) || isBridge;
    const clipPoly = isPerimeterEligible ? mainRoadBoundary : boundaryFeature;
    const clippedRuns = clipPolylineToPolygon(coords, clipPoly);
    if (clippedRuns.length === 0) continue;

    for (const run of clippedRuns) {
      const seg: Segment = {
        name: rawName,
        highway,
        ref: el.tags.ref?.split(';')[0]?.trim(),
        isBridge,
        isPedestrian,
        coords: run,
      };
      const list = groupedByName.get(key) ?? [];
      list.push(seg);
      groupedByName.set(key, list);
    }
  }

  console.log(`Found ${groupedByName.size} unique road names inside boundary. Stitching connected components...`);

  interface DraftRoad {
    baseKey: string;
    name: string;
    ref?: string;
    highway: string;
    isBridge: boolean;
    isPedestrian: boolean;
    coords: [number, number][][];
    lengthMeters: number;
    bbox: [number, number, number, number];
    center: [number, number];
    areas: string[];
  }

  const draftRoads: DraftRoad[] = [];

  for (const [key, segs] of groupedByName.entries()) {
    // Connected components within 140m (bridges dual carriageways, roundabouts, squares)
    const n = segs.length;
    const parent = Array.from({ length: n }, (_, i) => i);
    const find = (x: number): number => (parent[x] === x ? x : (parent[x] = find(parent[x])));
    const union = (a: number, b: number) => {
      const ra = find(a);
      const rb = find(b);
      if (ra !== rb) parent[ra] = rb;
    };

    for (let i = 0; i < n; i++) {
      for (let j = i + 1; j < n; j++) {
        if (find(i) === find(j)) continue;
        if (minDistanceBetweenLines(segs[i].coords, segs[j].coords) <= 140) {
          union(i, j);
        }
      }
    }

    const components = new Map<number, Segment[]>();
    for (let i = 0; i < n; i++) {
      const root = find(i);
      const list = components.get(root) ?? [];
      list.push(segs[i]);
      components.set(root, list);
    }

    for (const comp of components.values()) {
      const lines = simplifyMultiLine(comp.map((s) => s.coords));
      const lengthMeters = Math.round(lines.reduce((acc, l) => acc + polylineLengthMeters(l), 0));

      // Pick dominant highway type & canonical name
      let bestHighway = comp[0].highway;
      let bestPriority = HIGHWAY_PRIORITY[bestHighway] ?? 0;
      const nameCounts = new Map<string, number>();
      let ref: string | undefined;
      let bridgeLen = 0;
      let pedLen = 0;

      for (const s of comp) {
        const segLen = polylineLengthMeters(s.coords);
        nameCounts.set(s.name, (nameCounts.get(s.name) ?? 0) + segLen);
        const prio = HIGHWAY_PRIORITY[s.highway] ?? 0;
        if (prio > bestPriority) {
          bestPriority = prio;
          bestHighway = s.highway;
        }
        if (s.ref && !ref) ref = s.ref;
        if (s.isBridge) bridgeLen += segLen;
        if (s.isPedestrian) pedLen += segLen;
      }

      const canonicalName = [...nameCounts.entries()].sort((a, b) => b[1] - a[1])[0][0];
      const isBridge = bridgeLen > lengthMeters * 0.4 || /\bbridge\b/i.test(canonicalName);
      const isPedestrian = pedLen > lengthMeters * 0.6;

      // Filter very short stub noise (except bridges & named steps)
      if (lengthMeters < 18 && !isBridge) continue;
      if (bestHighway === 'steps' && lengthMeters < 20) continue;

      // Compute bbox and representative center (point closest to geometric midpoint of longest line)
      let minLng = Infinity;
      let minLat = Infinity;
      let maxLng = -Infinity;
      let maxLat = -Infinity;
      let longestLine = lines[0];
      let longestLen = 0;

      for (const line of lines) {
        const len = polylineLengthMeters(line);
        if (len > longestLen) {
          longestLen = len;
          longestLine = line;
        }
        for (const [lng, lat] of line) {
          if (lng < minLng) minLng = lng;
          if (lat < minLat) minLat = lat;
          if (lng > maxLng) maxLng = lng;
          if (lat > maxLat) maxLat = lat;
        }
      }

      const midIdx = Math.floor(longestLine.length / 2);
      const center = longestLine[midIdx];

      // Assign neighbourhoods by sampling vertices weighted by segment length
      const areaMeters = new Map<string, number>();
      for (const line of lines) {
        for (let i = 0; i < line.length - 1; i++) {
          const mid: [number, number] = [
            (line[i][0] + line[i + 1][0]) / 2,
            (line[i][1] + line[i + 1][1]) / 2,
          ];
          const segLen = haversineMeters(line[i], line[i + 1]);
          const pt = turf.point(mid);
          for (const area of areaFeatures) {
            // Quick bbox reject
            if (
              mid[0] < area.bbox[0] ||
              mid[0] > area.bbox[2] ||
              mid[1] < area.bbox[1] ||
              mid[1] > area.bbox[3]
            ) {
              continue;
            }
            if (turf.booleanPointInPolygon(pt, area.feature)) {
              areaMeters.set(area.id, (areaMeters.get(area.id) ?? 0) + segLen);
              break;
            }
          }
        }
      }

      let assignedAreas = [...areaMeters.entries()]
        .filter(([, m]) => m >= 35 || m >= lengthMeters * 0.18)
        .sort((a, b) => b[1] - a[1])
        .map(([id]) => id);

      // Fallback to nearest area centroid if on a seam
      if (assignedAreas.length === 0) {
        let nearestId = areaFeatures[0].id;
        let nearestDist = Infinity;
        for (const area of areaFeatures) {
          const d = haversineMeters(center, area.center);
          if (d < nearestDist) {
            nearestDist = d;
            nearestId = area.id;
          }
        }
        assignedAreas = [nearestId];
      }

      draftRoads.push({
        baseKey: key,
        name: canonicalName,
        ref,
        highway: bestHighway,
        isBridge,
        isPedestrian,
        coords: lines,
        lengthMeters,
        bbox: [minLng, minLat, maxLng, maxLat],
        center,
        areas: assignedAreas,
      });
    }
  }

  // Build stable unique IDs (disambiguating duplicate names in different areas)
  const keyCounts = new Map<string, number>();
  for (const r of draftRoads) {
    keyCounts.set(r.baseKey, (keyCounts.get(r.baseKey) ?? 0) + 1);
  }

  const usedIds = new Set<string>();
  const ids: string[] = draftRoads.map((r) => {
    const base = slugify(r.name);
    let candidate = (keyCounts.get(r.baseKey) ?? 1) > 1 ? `${base}-${r.areas[0]}` : base;
    let suffix = 2;
    while (usedIds.has(candidate)) {
      candidate = `${base}-${r.areas[0]}-${suffix++}`;
    }
    usedIds.add(candidate);
    return candidate;
  });

  // Compute spatial intersection graph via 40m grid hashing
  console.log(`Computing road intersection graph across ${draftRoads.length} stitched roads...`);
  const CELL_LNG = 0.00055; // ~38m at 51.45°N
  const CELL_LAT = 0.00035; // ~39m
  const grid = new Map<string, number[]>();

  const addToCell = (gx: number, gy: number, roadIdx: number) => {
    const k = `${gx},${gy}`;
    let bucket = grid.get(k);
    if (!bucket) {
      bucket = [];
      grid.set(k, bucket);
    }
    if (bucket[bucket.length - 1] !== roadIdx) {
      bucket.push(roadIdx);
    }
  };

  for (let idx = 0; idx < draftRoads.length; idx++) {
    const r = draftRoads[idx];
    for (const line of r.coords) {
      for (const [lng, lat] of line) {
        const gx = Math.floor(lng / CELL_LNG);
        const gy = Math.floor(lat / CELL_LAT);
        addToCell(gx, gy, idx);
      }
    }
  }

  const neighborSets: Array<Set<number>> = Array.from({ length: draftRoads.length }, () => new Set());
  for (const bucket of grid.values()) {
    if (bucket.length < 2 || bucket.length > 25) continue;
    for (let i = 0; i < bucket.length; i++) {
      for (let j = i + 1; j < bucket.length; j++) {
        const a = bucket[i];
        const b = bucket[j];
        if (a !== b) {
          neighborSets[a].add(b);
          neighborSets[b].add(a);
        }
      }
    }
  }

  // Classify tiers (using highway class, length, bridge/pedestrian status, and connectivity)
  const tiers: RoadTier[] = draftRoads.map((r, idx) => {
    const degree = neighborSets[idx].size;

    // Tier 1: Major Arterials & major road bridges
    if (['trunk', 'primary', 'secondary'].includes(r.highway)) {
      return 1;
    }
    if (r.isBridge && !r.isPedestrian && r.lengthMeters >= 45) {
      return 1;
    }

    // Tier 2: Key Connectors, notable pedestrian streets, named bridges, & major residential spines
    if (r.highway === 'tertiary') {
      return 2;
    }
    if (r.isBridge && r.lengthMeters >= 25) {
      return 2;
    }
    if (r.isPedestrian && r.lengthMeters >= 65 && (r.areas.includes('city-centre') || r.areas.includes('harbourside') || r.areas.includes('broadmead-old-market') || degree >= 3)) {
      return 2;
    }
    if (
      ['residential', 'unclassified'].includes(r.highway) &&
      (r.lengthMeters >= 450 || (r.lengthMeters >= 280 && degree >= 6))
    ) {
      return 2;
    }

    // Tier 4: Short closes, lanes, alleys, steps, minor pedestrian passages
    if (r.isPedestrian) {
      return 4;
    }
    if (r.lengthMeters < 85 || (MINOR_SUFFIX_RE.test(r.name) && r.lengthMeters < 180 && degree <= 2)) {
      return 4;
    }

    // Tier 3: Standard residential & local streets
    return 3;
  });

  // Finalize Road objects with sorted top-8 neighbors
  const roads: Road[] = draftRoads.map((r, idx) => {
    const sortedNeighbors = [...neighborSets[idx]]
      .sort((a, b) => {
        if (tiers[a] !== tiers[b]) return tiers[a] - tiers[b];
        return draftRoads[b].lengthMeters - draftRoads[a].lengthMeters;
      })
      .slice(0, 8)
      .map((nIdx) => ids[nIdx]);

    const road: Road = {
      id: ids[idx],
      name: r.name,
      tier: tiers[idx],
      highway: r.highway,
      areas: r.areas,
      lengthMeters: r.lengthMeters,
      bbox: r.bbox,
      center: r.center,
      neighbors: sortedNeighbors,
      coords: r.coords,
    };
    if (r.ref) road.ref = r.ref;
    if (r.isBridge) road.isBridge = true;
    if (r.isPedestrian) road.isPedestrian = true;
    return road;
  });

  // Sort roads nicely (Tier 1 -> 4, then longer roads first)
  roads.sort((a, b) => {
    if (a.tier !== b.tier) return a.tier - b.tier;
    return b.lengthMeters - a.lengthMeters;
  });

  // Build Area metadata + per-tier counts
  const areas: Area[] = areaFeatures.map((af) => {
    const areaRoads = roads.filter((r) => r.areas.includes(af.id));
    return {
      id: af.id,
      name: af.name,
      region: af.region,
      color: af.color,
      bbox: af.bbox,
      center: af.center,
      polygon: (af.feature.geometry.coordinates as Position[][]).map((ring) =>
        ring.map((p) => roundCoord([p[0], p[1]]))
      ),
      counts: {
        total: areaRoads.length,
        t1: areaRoads.filter((r) => r.tier === 1).length,
        t2: areaRoads.filter((r) => r.tier === 2).length,
        t3: areaRoads.filter((r) => r.tier === 3).length,
        t4: areaRoads.filter((r) => r.tier === 4).length,
      },
    };
  });

  const dataset: BristolDataset = {
    generatedAt: new Date().toISOString(),
    boundary: {
      type: 'Feature',
      properties: boundaryFeature.properties ?? {},
      geometry: {
        type: 'Polygon',
        coordinates: (boundaryFeature.geometry.coordinates as Position[][]).map((ring) =>
          ring.map((p) => roundCoord([p[0], p[1]]))
        ),
      },
    },
    areas,
    roads,
  };

  fs.mkdirSync(path.dirname(OUTPUT_PATH), { recursive: true });
  const jsonText = JSON.stringify(dataset);
  fs.writeFileSync(OUTPUT_PATH, jsonText);

  const sizeKb = (Buffer.byteLength(jsonText) / 1024).toFixed(1);
  console.log(`\nWrote ${path.relative(ROOT, OUTPUT_PATH)} (${sizeKb} KB)`);
  console.log(`Total stitched roads: ${roads.length}`);
  console.log(
    `  Tier 1 (Arterials): ${roads.filter((r) => r.tier === 1).length} | ` +
      `Tier 2 (Connectors): ${roads.filter((r) => r.tier === 2).length} | ` +
      `Tier 3 (Residential): ${roads.filter((r) => r.tier === 3).length} | ` +
      `Tier 4 (Closes/Lanes): ${roads.filter((r) => r.tier === 4).length}`
  );
  console.log(
    `  Bridges: ${roads.filter((r) => r.isBridge).length} | Pedestrianised: ${roads.filter((r) => r.isPedestrian).length}`
  );
  console.log('\nBreakdown by Area:');
  for (const a of areas) {
    console.log(
      `  ${a.name.padEnd(30)} Total: ${String(a.counts.total).padStart(3)} (T1:${String(a.counts.t1).padStart(2)}, T2:${String(a.counts.t2).padStart(2)}, T3:${String(a.counts.t3).padStart(3)}, T4:${String(a.counts.t4).padStart(3)})`
    );
  }
}

main();
