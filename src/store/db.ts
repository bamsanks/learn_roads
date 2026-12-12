import { openDB, type DBSchema, type IDBPDatabase } from 'idb';
import type { QuizSettings, StoredCard } from '../types';

interface RoadMemoDB extends DBSchema {
  cards: {
    key: string;
    value: StoredCard;
  };
  meta: {
    key: string;
    value: unknown;
  };
}

export const DEFAULT_SETTINGS: QuizSettings = {
  selectedAreas: ['clifton'],
  selectedTiers: [1, 2],
  mode: 'type',
  sessionSize: 12,
  newPerSession: 5,
  strictSuffix: false,
  showAreaLabels: true,
  showParkLabels: true,
  showMasteryOverlay: false,
};

let dbPromise: Promise<IDBPDatabase<RoadMemoDB>> | null = null;

function getDb() {
  if (!dbPromise) {
    dbPromise = openDB<RoadMemoDB>('bristol-road-memo-v1', 1, {
      upgrade(db) {
        if (!db.objectStoreNames.contains('cards')) {
          db.createObjectStore('cards', { keyPath: 'roadId' });
        }
        if (!db.objectStoreNames.contains('meta')) {
          db.createObjectStore('meta');
        }
      },
    });
  }
  return dbPromise;
}

export async function loadAllCards(): Promise<Record<string, StoredCard>> {
  const db = await getDb();
  const all = await db.getAll('cards');
  const map: Record<string, StoredCard> = {};
  for (const card of all) {
    map[card.roadId] = card;
  }
  return map;
}

export async function saveCard(card: StoredCard): Promise<void> {
  const db = await getDb();
  await db.put('cards', card);
}

export async function clearAllCards(): Promise<void> {
  const db = await getDb();
  await db.clear('cards');
}

export async function loadSettings(): Promise<QuizSettings> {
  const db = await getDb();
  const saved = (await db.get('meta', 'settings')) as Partial<QuizSettings> | undefined;
  return { ...DEFAULT_SETTINGS, ...(saved ?? {}) };
}

export async function saveSettings(settings: QuizSettings): Promise<void> {
  const db = await getDb();
  await db.put('meta', settings, 'settings');
}

export async function exportProgressJson(): Promise<string> {
  const cards = await loadAllCards();
  const settings = await loadSettings();
  return JSON.stringify(
    {
      version: 1,
      exportedAt: new Date().toISOString(),
      cards,
      settings,
    },
    null,
    2
  );
}

export async function importProgressJson(raw: string): Promise<Record<string, StoredCard>> {
  const parsed = JSON.parse(raw);
  if (!parsed || typeof parsed !== 'object' || !parsed.cards) {
    throw new Error('Invalid backup JSON: missing cards');
  }
  const db = await getDb();
  const tx = db.transaction('cards', 'readwrite');
  for (const card of Object.values(parsed.cards as Record<string, StoredCard>)) {
    if (card && typeof card.roadId === 'string') {
      await tx.store.put(card);
    }
  }
  await tx.done;
  return loadAllCards();
}
