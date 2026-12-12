import type { MatchResult } from '../types';

const ROAD_SUFFIXES = new Set([
  'road',
  'street',
  'avenue',
  'lane',
  'drive',
  'close',
  'court',
  'crescent',
  'place',
  'square',
  'terrace',
  'gardens',
  'park',
  'bridge',
  'way',
  'walk',
  'row',
  'grove',
  'vale',
  'parade',
  'quay',
  'wharf',
  'mews',
  'yard',
  'rise',
  'view',
  'passage',
  'steps',
  'bank',
  'green',
  'mount',
  'buildings',
  'mansions',
  'circus',
  'hill',
  'alley',
  'path',
  'causeway',
  'embankment',
  'esplanade',
  'promenade',
  'viaduct',
  'tunnel',
  'roundabout',
  'cut',
  'slip',
  'footbridge',
  'footpath',
  'approach',
  'brae',
  'broadway',
  'chase',
  'copse',
  'corner',
  'croft',
  'cross',
  'dale',
  'downs',
  'end',
  'field',
  'fields',
  'gate',
  'glade',
  'heath',
  'heights',
  'hurst',
  'knoll',
  'lawns',
  'lea',
  'leaze',
  'link',
  'lodge',
  'mall',
  'mead',
  'meadow',
  'meadows',
  'mile',
  'nook',
  'orchard',
  'paddock',
  'plain',
  'point',
  'portway',
  'quadrant',
  'reach',
  'ridge',
  'ring',
  'side',
  'slope',
  'spur',
  'stiles',
  'strand',
  'tree',
  'turn',
  'villas',
  'wood',
  'woods',
]);

const TRAILING_ABBREV: Record<string, string> = {
  rd: 'road',
  st: 'street',
  str: 'street',
  ave: 'avenue',
  av: 'avenue',
  ln: 'lane',
  dr: 'drive',
  cl: 'close',
  ct: 'court',
  crt: 'court',
  cres: 'crescent',
  cr: 'crescent',
  pl: 'place',
  sq: 'square',
  ter: 'terrace',
  terr: 'terrace',
  gdns: 'gardens',
  gdn: 'garden',
  pk: 'park',
  br: 'bridge',
  grv: 'grove',
  gr: 'grove',
  pde: 'parade',
  bldgs: 'buildings',
  bldg: 'building',
  cswy: 'causeway',
  embk: 'embankment',
  psge: 'passage',
  vls: 'villas',
  hl: 'hill',
  rbt: 'roundabout',
  wk: 'walk',
};

const DIRECTION_ABBREV: Record<string, string> = {
  n: 'north',
  s: 'south',
  e: 'east',
  w: 'west',
  nr: 'near',
  up: 'upper',
  lwr: 'lower',
  gt: 'great',
  lt: 'little',
};

export function normalizeRoadName(raw: string): string {
  let s = raw
    .toLowerCase()
    .normalize('NFKD')
    .replace(/[\u0300-\u036f]/g, '')
    .replace(/['’`]/g, '')
    .replace(/&/g, ' and ')
    .replace(/[^a-z0-9\s]/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();

  if (!s) return '';

  const tokens = s.split(' ');
  const out = tokens.map((tok, idx) => {
    // Leading or non-final "st" / "saint" -> "st"
    if (tok === 'saint') return 'st';
    // Final token abbreviation expansion ("park st" -> "park street")
    if (idx === tokens.length - 1 && tokens.length > 1 && TRAILING_ABBREV[tok]) {
      return TRAILING_ABBREV[tok];
    }
    // Non-final trailing abbreviations except "st" (e.g. "park rd north" -> "park road north")
    if (idx > 0 && idx < tokens.length - 1 && tok !== 'st' && TRAILING_ABBREV[tok]) {
      return TRAILING_ABBREV[tok];
    }
    if (tokens.length > 1 && DIRECTION_ABBREV[tok]) {
      return DIRECTION_ABBREV[tok];
    }
    return tok;
  });

  s = out.join(' ');
  return s;
}

export function splitBaseAndSuffix(normalized: string): { base: string; suffix: string } {
  const tokens = normalized.split(' ').filter(Boolean);
  if (tokens.length <= 1) {
    return { base: normalized, suffix: '' };
  }
  const last = tokens[tokens.length - 1];
  if (ROAD_SUFFIXES.has(last)) {
    return {
      base: tokens.slice(0, -1).join(' '),
      suffix: last,
    };
  }
  // Handle "Road North" / "Street East"
  if (
    tokens.length >= 3 &&
    ['north', 'south', 'east', 'west'].includes(last) &&
    ROAD_SUFFIXES.has(tokens[tokens.length - 2])
  ) {
    return {
      base: tokens.slice(0, -2).join(' ') + ' ' + last,
      suffix: tokens[tokens.length - 2],
    };
  }
  return { base: normalized, suffix: '' };
}

export function levenshtein(a: string, b: string): number {
  if (a === b) return 0;
  if (!a.length) return b.length;
  if (!b.length) return a.length;

  const prev = new Array<number>(b.length + 1);
  const curr = new Array<number>(b.length + 1);

  for (let j = 0; j <= b.length; j++) prev[j] = j;

  for (let i = 1; i <= a.length; i++) {
    curr[0] = i;
    for (let j = 1; j <= b.length; j++) {
      const cost = a[i - 1] === b[j - 1] ? 0 : 1;
      curr[j] = Math.min(prev[j] + 1, curr[j - 1] + 1, prev[j - 1] + cost);
    }
    for (let j = 0; j <= b.length; j++) prev[j] = curr[j];
  }
  return prev[b.length];
}

function similarity(a: string, b: string): number {
  const maxLen = Math.max(a.length, b.length);
  if (maxLen === 0) return 1;
  return 1 - levenshtein(a, b) / maxLen;
}

/**
 * Evaluates a user's typed road name against the canonical OSM name with graded closeness scoring.
 */
export function evaluateTypedAnswer(
  input: string,
  targetName: string,
  strictSuffix = false
): MatchResult {
  const userNorm = normalizeRoadName(input);
  const targetNorm = normalizeRoadName(targetName);

  if (!userNorm) {
    return { grade: 'miss', score: 0, feedback: 'No answer entered', accepted: false };
  }

  // 1. Exact normalized match
  if (userNorm === targetNorm) {
    return { grade: 'exact', score: 100, feedback: 'Spot on!', accepted: true };
  }

  // Also check ignoring leading "the "
  const userNoThe = userNorm.replace(/^the\s+/, '');
  const targetNoThe = targetNorm.replace(/^the\s+/, '');
  if (userNoThe === targetNoThe) {
    return { grade: 'exact', score: 98, feedback: 'Spot on!', accepted: true };
  }

  const userParts = splitBaseAndSuffix(userNoThe);
  const targetParts = splitBaseAndSuffix(targetNoThe);

  // 2. Exact base name match (omitted or different suffix)
  if (targetParts.suffix && userParts.base === targetParts.base) {
    if (!userParts.suffix) {
      if (strictSuffix) {
        return {
          grade: 'partial',
          score: 70,
          feedback: `Missing suffix ("${targetName}")`,
          accepted: false,
        };
      }
      return {
        grade: 'close',
        score: 88,
        feedback: `Close! Full name is ${targetName}`,
        accepted: true,
      };
    }
    // Wrong suffix (e.g. "Park Road" instead of "Park Street")
    if (strictSuffix) {
      return {
        grade: 'partial',
        score: 65,
        feedback: `Close — it's ${targetParts.suffix}, not ${userParts.suffix}`,
        accepted: false,
      };
    }
    return {
      grade: 'close',
      score: 80,
      feedback: `Almost! It's ${targetName} (not ${userParts.suffix})`,
      accepted: true,
    };
  }

  // 3. Typo check on full normalized string
  const fullDist = levenshtein(userNoThe, targetNoThe);
  const fullSim = similarity(userNoThe, targetNoThe);

  if (fullDist === 1 && targetNoThe.length >= 4) {
    return {
      grade: 'close',
      score: 92,
      feedback: `Tiny typo — ${targetName}`,
      accepted: true,
    };
  }
  if (fullDist === 2 && targetNoThe.length >= 8) {
    return {
      grade: 'close',
      score: 84,
      feedback: `Close spelling — ${targetName}`,
      accepted: true,
    };
  }

  // 4. Typo check on base name (e.g. "Whitladies" for "Whiteladies Road")
  if (targetParts.base.length >= 4) {
    const baseDist = levenshtein(userParts.base, targetParts.base);
    const baseSim = similarity(userParts.base, targetParts.base);

    if (
      (baseDist === 1 && targetParts.base.length >= 5) ||
      (baseDist === 2 && targetParts.base.length >= 9) ||
      baseSim >= 0.82
    ) {
      const score = Math.round(Math.min(86, 68 + baseSim * 18));
      const accepted = !strictSuffix || userParts.suffix === targetParts.suffix;
      return {
        grade: accepted ? 'close' : 'partial',
        score,
        feedback: `Close! Exact name is ${targetName}`,
        accepted,
      };
    }

    // 5. Partial credit for high token overlap or moderate similarity (65–81%)
    if (baseSim >= 0.68 || fullSim >= 0.72) {
      const score = Math.round(Math.max(baseSim, fullSim) * 85);
      return {
        grade: 'partial',
        score,
        feedback: `Nearly there (${score}% match) — ${targetName}`,
        accepted: false,
      };
    }
  }

  // Check distinctive multi-word token match (e.g. "Suspension Bridge" for "Clifton Suspension Bridge")
  const targetWords = targetParts.base.split(' ').filter((w) => w.length >= 4 && w !== 'bristol');
  const userWords = userParts.base.split(' ').filter((w) => w.length >= 4);
  if (targetWords.length >= 2 && userWords.length >= 1) {
    const matchedWords = userWords.filter((uw) =>
      targetWords.some((tw) => tw === uw || (tw.length >= 6 && levenshtein(tw, uw) <= 1))
    );
    if (matchedWords.length > 0 && matchedWords.length >= Math.ceil(targetWords.length / 2)) {
      const ratio = matchedWords.length / targetWords.length;
      const score = Math.round(50 + ratio * 25);
      return {
        grade: 'partial',
        score,
        feedback: `Partially right — full name is ${targetName}`,
        accepted: false,
      };
    }
  }

  return {
    grade: 'miss',
    score: Math.round(Math.max(0, fullSim * 45)),
    feedback: `Answer: ${targetName}`,
    accepted: false,
  };
}

/**
 * Generates a masked hint string like "W_________ R___"
 */
export function buildInitialsHint(targetName: string): string {
  return targetName
    .split(' ')
    .map((word) => {
      if (word.length <= 1) return word;
      const first = word[0];
      const rest = word.slice(1).replace(/[a-zA-Z]/g, '_');
      return first + rest;
    })
    .join(' ');
}

/**
 * Haversine distance in metres between two [lng, lat] points.
 */
export function haversineMeters(a: [number, number], b: [number, number]): number {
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

/**
 * Minimum distance in metres from a clicked [lng, lat] point to a MultiLineString road geometry.
 */
export function distancePointToRoadMeters(
  point: [number, number],
  coords: [number, number][][]
): { distanceMeters: number; nearestPoint: [number, number] } {
  const cosLat = Math.cos((point[1] * Math.PI) / 180);
  const scaleX = 111320 * cosLat;
  const scaleY = 110540;

  let bestDistSq = Infinity;
  let bestNearest: [number, number] = coords[0]?.[0] ?? point;

  const px = point[0] * scaleX;
  const py = point[1] * scaleY;

  for (const line of coords) {
    for (let i = 0; i < line.length - 1; i++) {
      const a = line[i];
      const b = line[i + 1];
      const ax = a[0] * scaleX;
      const ay = a[1] * scaleY;
      const bx = b[0] * scaleX;
      const by = b[1] * scaleY;

      const dx = bx - ax;
      const dy = by - ay;
      const lenSq = dx * dx + dy * dy;
      let t = 0;
      if (lenSq > 0) {
        t = Math.max(0, Math.min(1, ((px - ax) * dx + (py - ay) * dy) / lenSq));
      }
      const nx = ax + t * dx;
      const ny = ay + t * dy;
      const distSq = (px - nx) ** 2 + (py - ny) ** 2;

      if (distSq < bestDistSq) {
        bestDistSq = distSq;
        bestNearest = [a[0] + t * (b[0] - a[0]), a[1] + t * (b[1] - a[1])];
      }
    }
    if (line.length === 1) {
      const a = line[0];
      const dx = (a[0] - point[0]) * scaleX;
      const dy = (a[1] - point[1]) * scaleY;
      const distSq = dx * dx + dy * dy;
      if (distSq < bestDistSq) {
        bestDistSq = distSq;
        bestNearest = a;
      }
    }
  }

  return {
    distanceMeters: Math.round(Math.sqrt(bestDistSq)),
    nearestPoint: bestNearest,
  };
}

export function evaluateLocateAnswer(distanceMeters: number): MatchResult {
  if (distanceMeters <= 35) {
    return { grade: 'exact', score: 100, feedback: 'Spot on!', accepted: true };
  }
  if (distanceMeters <= 95) {
    const score = Math.round(95 - ((distanceMeters - 35) / 60) * 15);
    return {
      grade: 'close',
      score,
      feedback: `Very close! (${distanceMeters}m away)`,
      accepted: true,
    };
  }
  if (distanceMeters <= 220) {
    const score = Math.round(75 - ((distanceMeters - 95) / 125) * 25);
    return {
      grade: 'partial',
      score,
      feedback: `Nearby — ${distanceMeters}m away`,
      accepted: false,
    };
  }
  const distText =
    distanceMeters >= 1000
      ? `${(distanceMeters / 1000).toFixed(1)} km`
      : `${distanceMeters}m`;
  return {
    grade: 'miss',
    score: 0,
    feedback: `Missed — ${distText} away`,
    accepted: false,
  };
}
