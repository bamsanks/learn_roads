import { createEmptyCard, fsrs, Rating, State, type Card } from 'ts-fsrs';
import type { MasteryStatus, MatchGrade, Road, StoredCard } from '../types';

const scheduler = fsrs({
  enable_fuzz: true,
  maximum_interval: 365,
});

export function toFsrsCard(stored?: StoredCard): Card {
  if (!stored) return createEmptyCard(new Date());
  return {
    due: new Date(stored.due),
    stability: stored.stability,
    difficulty: stored.difficulty,
    elapsed_days: stored.elapsed_days,
    scheduled_days: stored.scheduled_days,
    learning_steps: stored.learning_steps ?? 0,
    reps: stored.reps,
    lapses: stored.lapses,
    state: stored.state as State,
    last_review: stored.last_review ? new Date(stored.last_review) : undefined,
  };
}

export function ratingFromResult(grade: MatchGrade, hintsUsed: number, score: number): Rating {
  if (grade === 'miss') return Rating.Again;
  if (grade === 'partial') return Rating.Hard;
  if (hintsUsed >= 2) return Rating.Hard;
  if (grade === 'close' || hintsUsed === 1) return Rating.Hard;
  // Exact & no hints
  return score >= 100 ? Rating.Easy : Rating.Good;
}

export function reviewRoadCard(
  roadId: string,
  existing: StoredCard | undefined,
  grade: MatchGrade,
  score: number,
  hintsUsed: number,
  overrideRating?: Rating
): StoredCard {
  const now = new Date();
  const card = toFsrsCard(existing);
  const rating = overrideRating ?? ratingFromResult(grade, hintsUsed, score);
  const result = scheduler.repeat(card, now);

  // Extract matching rating outcome cleanly
  let nextCard: Card;
  switch (rating) {
    case Rating.Again:
      nextCard = result[Rating.Again].card;
      break;
    case Rating.Hard:
      nextCard = result[Rating.Hard].card;
      break;
    case Rating.Easy:
      nextCard = result[Rating.Easy].card;
      break;
    default:
      nextCard = result[Rating.Good].card;
      break;
  }

  const prevAttempts = existing?.totalAttempts ?? 0;
  const prevCorrect = existing?.correctAttempts ?? 0;
  const prevBest = existing?.bestScore ?? 0;
  const isCorrect = grade === 'exact' || grade === 'close';

  return {
    roadId,
    due: nextCard.due.toISOString(),
    stability: nextCard.stability,
    difficulty: nextCard.difficulty,
    elapsed_days: nextCard.elapsed_days,
    scheduled_days: nextCard.scheduled_days,
    learning_steps: nextCard.learning_steps ?? 0,
    reps: nextCard.reps,
    lapses: nextCard.lapses,
    state: nextCard.state,
    last_review: now.toISOString(),
    totalAttempts: prevAttempts + 1,
    correctAttempts: prevCorrect + (isCorrect ? 1 : 0),
    bestScore: Math.max(prevBest, score),
  };
}

export function getMasteryStatus(card?: StoredCard): MasteryStatus {
  if (!card || card.totalAttempts === 0) return 'unseen';
  if (card.state === State.Review && card.stability >= 6 && card.reps >= 2) {
    return 'mastered';
  }
  if (card.state === State.Review && card.reps >= 1) {
    return 'review';
  }
  return 'learning';
}

export function isCardDue(card: StoredCard, now = new Date()): boolean {
  return new Date(card.due).getTime() <= now.getTime();
}

export function formatNextReview(dueIso: string): string {
  const diffMs = new Date(dueIso).getTime() - Date.now();
  if (diffMs <= 60_000) return 'Now';
  const mins = Math.round(diffMs / 60_000);
  if (mins < 60) return `in ${mins}m`;
  const hrs = Math.round(mins / 60);
  if (hrs < 36) return `in ${hrs}h`;
  const days = Math.round(hrs / 24);
  return `in ${days}d`;
}

/**
 * Builds an optimal study queue for the filtered roads:
 * 1. Overdue & due cards first (most overdue first)
 * 2. Learning / struggling cards
 * 3. Up to `newPerSession` unseen roads (prioritising lower tier & longer prominent roads first)
 * 4. If session isn't full yet, fill with upcoming review cards closest to due
 */
export function buildSessionQueue(
  pool: Road[],
  cards: Record<string, StoredCard>,
  sessionSize: number,
  newPerSession: number
): Road[] {
  const now = new Date();
  const due: Array<{ road: Road; dueTs: number }> = [];
  const unseen: Road[] = [];
  const upcoming: Array<{ road: Road; dueTs: number }> = [];

  for (const road of pool) {
    const card = cards[road.id];
    if (!card || card.totalAttempts === 0) {
      unseen.push(road);
    } else if (isCardDue(card, now)) {
      due.push({ road, dueTs: new Date(card.due).getTime() });
    } else {
      upcoming.push({ road, dueTs: new Date(card.due).getTime() });
    }
  }

  due.sort((a, b) => a.dueTs - b.dueTs);
  upcoming.sort((a, b) => a.dueTs - b.dueTs);

  // Order unseen by tier ascending, then prominence (length) with light shuffle within top chunk
  unseen.sort((a, b) => {
    if (a.tier !== b.tier) return a.tier - b.tier;
    return b.lengthMeters - a.lengthMeters;
  });

  // Take a slightly shuffled slice of the top unseen roads so sessions feel fresh
  const unseenCandidates = unseen.slice(0, Math.max(newPerSession * 3, 18));
  for (let i = unseenCandidates.length - 1; i > 0; i--) {
    const j = Math.floor(Math.random() * (i + 1));
    [unseenCandidates[i], unseenCandidates[j]] = [unseenCandidates[j], unseenCandidates[i]];
  }

  const queue: Road[] = [];
  const added = new Set<string>();

  // 1. Add due reviews (leave room for at least a few new roads if user has unseen)
  const maxDue =
    unseen.length > 0 ? Math.max(sessionSize - Math.min(newPerSession, unseen.length), 1) : sessionSize;
  for (const item of due) {
    if (queue.length >= maxDue) break;
    queue.push(item.road);
    added.add(item.road.id);
  }

  // 2. Add new roads
  let newAdded = 0;
  for (const road of unseenCandidates) {
    if (queue.length >= sessionSize || newAdded >= newPerSession) break;
    if (added.has(road.id)) continue;
    queue.push(road);
    added.add(road.id);
    newAdded++;
  }

  // 3. If still room, add more due cards
  for (const item of due) {
    if (queue.length >= sessionSize) break;
    if (added.has(item.road.id)) continue;
    queue.push(item.road);
    added.add(item.road.id);
  }

  // 4. If still room, add more unseen or upcoming practice cards
  for (const road of unseen) {
    if (queue.length >= sessionSize) break;
    if (added.has(road.id)) continue;
    queue.push(road);
    added.add(road.id);
  }

  for (const item of upcoming) {
    if (queue.length >= sessionSize) break;
    if (added.has(item.road.id)) continue;
    queue.push(item.road);
    added.add(item.road.id);
  }

  // Interleave gently so due & new cards aren't rigidly segregated
  for (let i = queue.length - 1; i > 0; i--) {
    const j = Math.floor(Math.random() * (i + 1));
    [queue[i], queue[j]] = [queue[j], queue[i]];
  }

  return queue;
}
