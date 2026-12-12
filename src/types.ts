export type RoadTier = 1 | 2 | 3 | 4;

export type RegionName = 'West' | 'Central' | 'North' | 'East' | 'South';

export interface Road {
  id: string;
  name: string;
  ref?: string;
  tier: RoadTier;
  highway: string;
  isBridge?: boolean;
  isPedestrian?: boolean;
  areas: string[];
  lengthMeters: number;
  bbox: [number, number, number, number]; // [minLng, minLat, maxLng, maxLat]
  center: [number, number]; // [lng, lat]
  neighbors: string[]; // intersecting road IDs
  coords: [number, number][][]; // MultiLineString
}

export interface AreaStats {
  total: number;
  t1: number;
  t2: number;
  t3: number;
  t4: number;
}

export interface Area {
  id: string;
  name: string;
  region: RegionName;
  color: string;
  bbox: [number, number, number, number];
  center: [number, number];
  polygon: [number, number][][];
  counts: AreaStats;
}

export interface BoundaryGeoJSON {
  type: 'Feature';
  properties: Record<string, unknown>;
  geometry: {
    type: 'Polygon';
    coordinates: [number, number][][];
  };
}

export interface BristolDataset {
  generatedAt: string;
  boundary: BoundaryGeoJSON;
  areas: Area[];
  roads: Road[];
}

export type QuizMode = 'type' | 'choice' | 'locate';

export type AppView = 'quiz' | 'explore' | 'inspector';

export type MatchGrade = 'exact' | 'close' | 'partial' | 'miss';

export interface MatchResult {
  grade: MatchGrade;
  score: number; // 0-100
  feedback: string;
  accepted: boolean;
}

export interface StoredCard {
  roadId: string;
  due: string; // ISO string
  stability: number;
  difficulty: number;
  elapsed_days: number;
  scheduled_days: number;
  learning_steps: number;
  reps: number;
  lapses: number;
  state: number; // FSRS State enum: 0=New, 1=Learning, 2=Review, 3=Relearning
  last_review?: string;
  totalAttempts: number;
  correctAttempts: number;
  bestScore: number;
}

export type MasteryStatus = 'unseen' | 'learning' | 'review' | 'mastered';

export interface QuizSettings {
  selectedAreas: string[]; // empty means all areas
  selectedTiers: RoadTier[];
  mode: QuizMode;
  sessionSize: number;
  newPerSession: number;
  strictSuffix: boolean;
  showAreaLabels: boolean;
  showParkLabels: boolean;
  showMasteryOverlay: boolean;
}
