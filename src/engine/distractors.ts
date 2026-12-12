import type { Road } from '../types';
import { haversineMeters, normalizeRoadName } from './matcher';

/**
 * Generates 3 plausible distractor roads + the target road (4 total, shuffled).
 * Prefers nearby roads in the same neighbourhood and same (or adjacent) tier with distinct names.
 */
export function buildMultipleChoiceOptions(
  target: Road,
  allRoads: Road[],
  count = 4
): Road[] {
  const targetNorm = normalizeRoadName(target.name);
  const usedNames = new Set<string>([targetNorm]);
  const chosen: Road[] = [target];

  const primaryArea = target.areas[0];
  const neighborSet = new Set(target.neighbors);

  // Score candidates by plausibility
  const candidates = allRoads
    .filter((r) => r.id !== target.id && normalizeRoadName(r.name) !== targetNorm)
    .map((r) => {
      const dist = haversineMeters(target.center, r.center);
      const sameTier = r.tier === target.tier ? 0 : Math.abs(r.tier - target.tier) * 400;
      const sameArea = r.areas.includes(primaryArea) ? -350 : 0;
      const isNeighbor = neighborSet.has(r.id) ? -250 : 0;
      const jitter = Math.random() * 650;
      return {
        road: r,
        rank: dist + sameTier + sameArea + isNeighbor + jitter,
      };
    })
    .sort((a, b) => a.rank - b.rank);

  for (const c of candidates) {
    if (chosen.length >= count) break;
    const norm = normalizeRoadName(c.road.name);
    if (usedNames.has(norm)) continue;
    usedNames.add(norm);
    chosen.push(c.road);
  }

  // Shuffle final options
  for (let i = chosen.length - 1; i > 0; i--) {
    const j = Math.floor(Math.random() * (i + 1));
    [chosen[i], chosen[j]] = [chosen[j], chosen[i]];
  }

  return chosen;
}
