import fs from 'node:fs';
import type { BristolDataset } from '../src/types';

const d = JSON.parse(fs.readFileSync('public/data/bristol-roads.json', 'utf8')) as BristolDataset;
const perimeter = [
  'Portway',
  'Upper Belgrave Road',
  'Westbury Road',
  'Coldharbour Road',
  'Kellaway Avenue',
  'Gloucester Road',
  'Muller Road',
  'Fishponds Road',
  'Whitehall Road',
  'Church Road',
  'Feeder Road',
  'Bath Road',
  'Wells Road',
  "Saint John's Lane",
  'Parson Street',
  'Bedminster Down Road',
  'Winterstoke Road',
  'Brunel Way',
];

for (const name of perimeter) {
  const hit = d.roads.find((r) => r.name.toLowerCase() === name.toLowerCase());
  console.log(
    name.padEnd(24),
    hit
      ? `OK  T${hit.tier} ${String(hit.lengthMeters).padStart(4)}m [${hit.areas.join(', ')}]`
      : 'MISSING'
  );
}
