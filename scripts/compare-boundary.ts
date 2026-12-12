import fs from 'node:fs';
import * as turf from '@turf/turf';

const userFC = JSON.parse(fs.readFileSync('independent_area_poly.json', 'utf8'));
const ourFC = JSON.parse(fs.readFileSync('data/source/boundary.geojson', 'utf8'));
const areasFC = JSON.parse(fs.readFileSync('data/source/areas.geojson', 'utf8'));
const rawOsm = JSON.parse(fs.readFileSync('data/cache/bristol-osm-raw.json', 'utf8'));

const userPoly = userFC.features[0];
const ourPoly = ourFC.features[0];

console.log('User poly vertices:', userPoly.geometry.coordinates[0].length);
console.log('User bbox:', turf.bbox(userPoly).map((n) => n.toFixed(5)));
console.log('Our  bbox:', turf.bbox(ourPoly).map((n) => n.toFixed(5)));
console.log('User area km2:', (turf.area(userPoly) / 1e6).toFixed(2));
console.log('Our  area km2:', (turf.area(ourPoly) / 1e6).toFixed(2));

const inter = turf.intersect(turf.featureCollection([userPoly, ourPoly]));
console.log('Overlap km2:  ', inter ? (turf.area(inter) / 1e6).toFixed(2) : 0);

console.log('\nUser poly vs our 20 areas (overlap % of area):');
for (const a of areasFC.features) {
  const ov = turf.intersect(turf.featureCollection([userPoly, a]));
  const pct = ov ? Math.round((turf.area(ov) / turf.area(a)) * 100) : 0;
  console.log(' ', a.properties.name.padEnd(30), String(pct).padStart(3) + '%');
}

const bufferedUser = turf.buffer(userPoly, 0.08, { units: 'kilometers' })!;

const borderMainRoads = new Set<string>();
const userOnlyMainRoads = new Set<string>();
const ourOnlyMainRoads = new Set<string>();

for (const el of rawOsm.elements) {
  if (el.type !== 'way' || !el.tags?.name || !el.geometry?.length) continue;
  const hw = el.tags.highway;
  if (!['trunk', 'primary', 'secondary', 'tertiary'].includes(hw)) continue;
  const mid = el.geometry[Math.floor(el.geometry.length / 2)];
  const pt = turf.point([mid.lon, mid.lat]);
  const inUser = turf.booleanPointInPolygon(pt, userPoly);
  const inUserBuf = turf.booleanPointInPolygon(pt, bufferedUser);
  const inOur = turf.booleanPointInPolygon(pt, ourPoly);

  if (inUserBuf && !inUser) {
    borderMainRoads.add(`${el.tags.name} (${hw})`);
  }
  if (inUser && !inOur) {
    userOnlyMainRoads.add(`${el.tags.name} (${hw})`);
  }
  if (inOur && !inUserBuf) {
    ourOnlyMainRoads.add(`${el.tags.name} (${hw})`);
  }
}

console.log('\nMain roads running right along user boundary (outside strict poly, within 80m buffer):');
console.log(' ', [...borderMainRoads].sort().join(', '));
console.log('\nMain roads in User poly but NOT in Our draft (within cached bbox):');
console.log(' ', [...userOnlyMainRoads].sort().join(', '));
console.log('\nMain roads in Our draft but NOT in User poly (+80m):');
console.log(' ', [...ourOnlyMainRoads].sort().join(', '));
