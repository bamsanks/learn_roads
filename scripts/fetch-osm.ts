import fs from 'node:fs';
import path from 'node:path';
import * as turf from '@turf/turf';

const ROOT = process.cwd();
const BOUNDARY_PATH = path.join(ROOT, 'data/source/boundary.geojson');
const CACHE_DIR = path.join(ROOT, 'data/cache');
const CACHE_FILE = path.join(CACHE_DIR, 'bristol-osm-raw.json');

const OVERPASS_ENDPOINTS = [
  'https://overpass-api.de/api/interpreter',
  'https://overpass.kumi.systems/api/interpreter',
  'https://maps.mail.ru/osm/tools/overpass/api/interpreter',
];

async function main() {
  const boundaryFC = JSON.parse(fs.readFileSync(BOUNDARY_PATH, 'utf-8'));
  const [minLng, minLat, maxLng, maxLat] = turf.bbox(boundaryFC);

  // Add slight buffer so border roads include clean intersections
  const pad = 0.004;
  const south = (minLat - pad).toFixed(5);
  const west = (minLng - pad).toFixed(5);
  const north = (maxLat + pad).toFixed(5);
  const east = (maxLng + pad).toFixed(5);

  const bboxStr = `${south},${west},${north},${east}`;
  console.log(`Fetching Bristol OSM roads within bbox (${bboxStr})...`);

  const query = `
[out:json][timeout:90];
(
  way["highway"~"^(trunk|primary|secondary|tertiary|unclassified|residential|living_street|pedestrian|steps)$"]["name"](${bboxStr});
  way["highway"~"^(footway|cycleway|path)$"]["bridge"]["name"](${bboxStr});
);
out tags geom;
`.trim();

  let lastError: Error | null = null;
  for (const endpoint of OVERPASS_ENDPOINTS) {
    try {
      console.log(`Querying ${endpoint}...`);
      const res = await fetch(endpoint, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/x-www-form-urlencoded',
          'User-Agent': 'BristolRoadKnowledge/0.1 (local-dev)',
        },
        body: 'data=' + encodeURIComponent(query),
      });

      if (!res.ok) {
        const text = await res.text();
        throw new Error(`HTTP ${res.status}: ${text.slice(0, 200)}`);
      }

      const data = await res.json();
      if (!Array.isArray(data.elements)) {
        throw new Error('Unexpected Overpass payload (no elements array)');
      }

      fs.mkdirSync(CACHE_DIR, { recursive: true });
      fs.writeFileSync(CACHE_FILE, JSON.stringify(data));
      console.log(`Saved ${data.elements.length} OSM ways to ${path.relative(ROOT, CACHE_FILE)}`);
      return;
    } catch (err) {
      lastError = err as Error;
      console.warn(`Failed on ${endpoint}: ${lastError.message}`);
    }
  }

  throw lastError ?? new Error('All Overpass endpoints failed');
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
