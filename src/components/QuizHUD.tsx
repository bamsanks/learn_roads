import { useEffect, useRef } from 'react';
import {
  ArrowRight,
  Compass,
  Crosshair,
  HelpCircle,
  Lightbulb,
  RotateCcw,
  Sparkles,
  Trophy,
} from 'lucide-react';
import type { Area, MatchResult, QuizMode, Road, StoredCard } from '../types';
import { buildInitialsHint } from '../engine/matcher';
import { formatNextReview } from '../engine/fsrs';

interface QuizHUDProps {
  mode: QuizMode;
  queue: Road[];
  currentIndex: number;
  activeRoad: Road | null;
  allRoadsById: Map<string, Road>;
  areasById: Map<string, Area>;
  typedInput: string;
  onChangeTypedInput: (val: string) => void;
  onSubmitTyped: () => void;
  choiceOptions: Road[];
  selectedChoiceId: string | null;
  onSelectChoice: (road: Road) => void;
  hintLevel: 0 | 1 | 2;
  onRequestHint: () => void;
  onGiveUp: () => void;
  result: MatchResult | null;
  updatedCard: StoredCard | null;
  onNext: () => void;
  onRecenter: () => void;
  sessionStats: {
    answered: number;
    totalScore: number;
    exact: number;
    close: number;
    missed: number;
    streak: number;
  };
  sessionFinished: boolean;
  onStartNewSession: () => void;
  onQuickExpandTier?: () => void;
  canExpandTier: boolean;
}

const TIER_LABELS: Record<number, { label: string; cls: string }> = {
  1: { label: 'Tier 1 • Arterial', cls: 'bg-amber-500/15 text-amber-300 border-amber-500/30' },
  2: { label: 'Tier 2 • Connector', cls: 'bg-sky-500/15 text-sky-300 border-sky-500/30' },
  3: { label: 'Tier 3 • Residential', cls: 'bg-violet-500/15 text-violet-300 border-violet-500/30' },
  4: { label: 'Tier 4 • Lane / Close', cls: 'bg-slate-500/15 text-slate-300 border-slate-500/30' },
};

export function QuizHUD({
  mode,
  queue,
  currentIndex,
  activeRoad,
  allRoadsById,
  areasById,
  typedInput,
  onChangeTypedInput,
  onSubmitTyped,
  choiceOptions,
  selectedChoiceId,
  onSelectChoice,
  hintLevel,
  onRequestHint,
  onGiveUp,
  result,
  updatedCard,
  onNext,
  onRecenter,
  sessionStats,
  sessionFinished,
  onStartNewSession,
  onQuickExpandTier,
  canExpandTier,
}: QuizHUDProps) {
  const inputRef = useRef<HTMLInputElement | null>(null);

  useEffect(() => {
    // Auto-focus input on desktop, but avoid popping the virtual keyboard over the map on touch phones
    const isFinePointer =
      typeof window !== 'undefined' && window.matchMedia('(pointer: fine)').matches;
    if (isFinePointer && mode === 'type' && !result && !sessionFinished) {
      inputRef.current?.focus();
    }
  }, [mode, result, sessionFinished, activeRoad?.id]);

  // Global keyboard shortcuts for snappy desktop studying
  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      if (sessionFinished) {
        if (e.key === 'Enter') {
          e.preventDefault();
          onStartNewSession();
        }
        return;
      }

      if (result) {
        if (e.key === 'Enter' || e.key === ' ') {
          e.preventDefault();
          onNext();
        }
        return;
      }

      const tag = (e.target as HTMLElement | null)?.tagName;
      const inInput = tag === 'INPUT' || tag === 'TEXTAREA';

      if (mode === 'choice' && !inInput) {
        const num = Number(e.key);
        if (num >= 1 && num <= choiceOptions.length) {
          e.preventDefault();
          onSelectChoice(choiceOptions[num - 1]);
        }
      }

      if (!inInput && (e.key === 'h' || e.key === 'H')) {
        e.preventDefault();
        onRequestHint();
      }
    };

    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [sessionFinished, result, mode, choiceOptions, onNext, onSelectChoice, onRequestHint, onStartNewSession]);

  if (queue.length === 0) {
    return (
      <div className="pointer-events-auto mx-auto w-full max-w-xl rounded-2xl border border-slate-700/80 bg-slate-950/92 p-6 text-center shadow-2xl backdrop-blur-xl">
        <p className="text-sm font-medium text-slate-200">
          No roads match your current area and tier filters.
        </p>
        <p className="mt-1 text-xs text-slate-400">
          Select at least one Bristol area and road tier in the left sidebar to begin.
        </p>
      </div>
    );
  }

  if (sessionFinished) {
    const avgScore =
      sessionStats.answered > 0 ? Math.round(sessionStats.totalScore / sessionStats.answered) : 0;
    return (
      <div className="pointer-events-auto mx-auto w-full max-w-xl rounded-2xl border border-emerald-500/30 bg-slate-950/95 p-4 shadow-2xl backdrop-blur-xl sm:p-6">
        <div className="flex items-center gap-3">
          <div className="flex h-10 w-10 shrink-0 items-center justify-center rounded-xl bg-emerald-500/15 text-emerald-400 sm:h-11 sm:w-11">
            <Trophy className="h-5 w-5 sm:h-6 sm:w-6" />
          </div>
          <div>
            <h2 className="text-base font-bold text-slate-100 sm:text-lg">Session Complete!</h2>
            <p className="text-xs text-slate-400">
              Spaced repetition intervals updated for all {sessionStats.answered} reviews.
            </p>
          </div>
        </div>

        <div className="mt-4 grid grid-cols-2 gap-2 text-center sm:grid-cols-4 sm:gap-2.5">
          <div className="rounded-xl border border-slate-800 bg-slate-900/80 p-2.5 sm:p-3">
            <div className="text-lg font-bold text-amber-300 sm:text-xl">{avgScore}%</div>
            <div className="text-[10px] uppercase tracking-wider text-slate-400">Avg Score</div>
          </div>
          <div className="rounded-xl border border-slate-800 bg-slate-900/80 p-2.5 sm:p-3">
            <div className="text-lg font-bold text-emerald-400 sm:text-xl">{sessionStats.exact}</div>
            <div className="text-[10px] uppercase tracking-wider text-slate-400">Spot On</div>
          </div>
          <div className="rounded-xl border border-slate-800 bg-slate-900/80 p-2.5 sm:p-3">
            <div className="text-lg font-bold text-amber-400 sm:text-xl">{sessionStats.close}</div>
            <div className="text-[10px] uppercase tracking-wider text-slate-400">Close</div>
          </div>
          <div className="rounded-xl border border-slate-800 bg-slate-900/80 p-2.5 sm:p-3">
            <div className="text-lg font-bold text-rose-400 sm:text-xl">{sessionStats.missed}</div>
            <div className="text-[10px] uppercase tracking-wider text-slate-400">Missed</div>
          </div>
        </div>

        <div className="mt-4 flex flex-col gap-2 sm:mt-5 sm:flex-row sm:items-center sm:gap-2.5">
          <button
            onClick={onStartNewSession}
            className="inline-flex flex-1 items-center justify-center gap-2 rounded-xl bg-amber-500 px-4 py-2.5 text-sm font-semibold text-slate-950 transition hover:bg-amber-400"
          >
            <RotateCcw className="h-4 w-4" />
            Next Session
          </button>
          {canExpandTier && onQuickExpandTier && avgScore >= 75 && (
            <button
              onClick={onQuickExpandTier}
              className="inline-flex items-center justify-center gap-1.5 rounded-xl border border-sky-500/40 bg-sky-500/15 px-3.5 py-2.5 text-xs font-semibold text-sky-200 transition hover:bg-sky-500/25"
            >
              <Sparkles className="h-4 w-4" />
              Step Up Difficulty
            </button>
          )}
        </div>
      </div>
    );
  }

  if (!activeRoad) return null;

  const tierInfo = TIER_LABELS[activeRoad.tier];
  const primaryAreaName = areasById.get(activeRoad.areas[0])?.name ?? '';
  const firstNeighborName = activeRoad.neighbors[0]
    ? allRoadsById.get(activeRoad.neighbors[0])?.name
    : null;
  const progressPct = Math.round(((currentIndex + (result ? 1 : 0)) / queue.length) * 100);

  return (
    <div className="pointer-events-auto mx-auto w-full max-w-2xl rounded-2xl border border-slate-700/80 bg-slate-950/92 shadow-2xl backdrop-blur-xl">
      {/* Slim Progress Header */}
      <div className="flex items-center justify-between gap-2 border-b border-slate-800/80 px-3 py-2 sm:px-4 sm:py-2.5">
        <div className="flex items-center gap-2 sm:gap-2.5">
          <span className="text-xs font-semibold text-slate-300">
            {currentIndex + 1} <span className="text-slate-500">/ {queue.length}</span>
          </span>
          <div className="h-1.5 w-16 overflow-hidden rounded-full bg-slate-800 sm:w-28">
            <div
              className="h-full rounded-full bg-amber-400 transition-all duration-300"
              style={{ width: `${progressPct}%` }}
            />
          </div>
          {sessionStats.streak >= 2 && (
            <span className="rounded-full bg-emerald-500/15 px-2 py-0.5 text-[10px] font-semibold text-emerald-300 sm:text-[11px]">
              {sessionStats.streak}🔥
            </span>
          )}
        </div>

        <div className="flex items-center gap-1 sm:gap-1.5">
          <span
            className={`rounded-md border px-1.5 py-0.5 text-[10px] font-medium sm:px-2 sm:text-[11px] ${tierInfo.cls}`}
          >
            <span className="sm:hidden">T{activeRoad.tier}</span>
            <span className="hidden sm:inline">{tierInfo.label}</span>
          </span>
          {activeRoad.isBridge && (
            <span className="rounded-md border border-cyan-500/30 bg-cyan-500/15 px-1.5 py-0.5 text-[10px] font-medium text-cyan-300 sm:px-2 sm:text-[11px]">
              Bridge
            </span>
          )}
          {activeRoad.isPedestrian && (
            <span className="rounded-md border border-amber-500/30 bg-amber-500/10 px-1.5 py-0.5 text-[10px] font-medium text-amber-200 sm:px-2 sm:text-[11px]">
              Ped
            </span>
          )}
          <button
            onClick={onRecenter}
            className="ml-0.5 rounded-md p-1.5 text-slate-400 hover:bg-slate-800 hover:text-slate-200"
            title="Re-centre map on road"
            aria-label="Re-centre map on road"
          >
            <Compass className="h-4 w-4" />
          </button>
        </div>
      </div>

      {/* Main Prompt & Controls */}
      <div className="p-3 sm:p-4">
        {mode === 'locate' ? (
          <div className="flex flex-col gap-2.5 sm:flex-row sm:items-center sm:justify-between sm:gap-4">
            <div>
              <div className="flex items-center gap-1.5 text-xs font-medium text-slate-400">
                <Crosshair className="h-3.5 w-3.5 text-amber-400" />
                Tap on the map to locate:
              </div>
              <div className="mt-0.5 text-lg font-bold tracking-tight text-white sm:text-xl">
                {activeRoad.name}
                {activeRoad.ref && (
                  <span className="ml-2 rounded bg-slate-800 px-1.5 py-0.5 text-xs font-semibold text-slate-300">
                    {activeRoad.ref}
                  </span>
                )}
              </div>
              <div className="mt-0.5 text-xs text-slate-400">
                Area: <span className="text-slate-200">{primaryAreaName}</span>
                {hintLevel >= 1 && firstNeighborName && (
                  <span className="ml-2 text-sky-300">• Near {firstNeighborName}</span>
                )}
              </div>
            </div>

            {!result && (
              <div className="flex items-center gap-2">
                {hintLevel < 1 && firstNeighborName && (
                  <button
                    onClick={onRequestHint}
                    className="inline-flex flex-1 items-center justify-center gap-1.5 rounded-lg border border-slate-700 bg-slate-900 px-3 py-2 text-xs font-medium text-slate-200 hover:bg-slate-800 sm:flex-initial"
                  >
                    <Lightbulb className="h-3.5 w-3.5 text-amber-400" />
                    Hint
                  </button>
                )}
                <button
                  onClick={onGiveUp}
                  className="inline-flex flex-1 items-center justify-center gap-1.5 rounded-lg border border-slate-800 bg-slate-900/60 px-3 py-2 text-xs font-medium text-slate-400 hover:text-slate-200 sm:flex-initial"
                >
                  Reveal
                </button>
              </div>
            )}
          </div>
        ) : (
          <div>
            <div className="mb-2 flex flex-wrap items-center justify-between gap-2 sm:mb-2.5">
              <div className="text-xs text-slate-400">
                Road in <span className="font-semibold text-slate-200">{primaryAreaName}</span>
                {activeRoad.ref && (
                  <span className="ml-1.5 rounded bg-slate-800 px-1.5 py-0.5 text-[11px] font-semibold text-amber-200">
                    {activeRoad.ref}
                  </span>
                )}
              </div>

              {!result && mode === 'type' && (
                <div className="flex items-center gap-1.5">
                  <button
                    onClick={onRequestHint}
                    disabled={hintLevel >= 2}
                    className="inline-flex items-center gap-1 rounded-md border border-slate-700 bg-slate-900 px-2.5 py-1.5 text-[11px] font-medium text-slate-200 transition hover:bg-slate-800 disabled:opacity-40 sm:py-1"
                  >
                    <Lightbulb className="h-3 w-3 text-amber-400" />
                    {hintLevel === 0 ? 'Hint' : hintLevel === 1 ? 'Letters' : 'Shown'}
                  </button>
                  <button
                    onClick={onGiveUp}
                    className="inline-flex items-center gap-1 rounded-md border border-slate-800 px-2.5 py-1.5 text-[11px] font-medium text-slate-400 hover:bg-slate-800 hover:text-slate-200 sm:py-1"
                  >
                    <HelpCircle className="h-3 w-3" />
                    Reveal
                  </button>
                </div>
              )}
            </div>

            {/* Active Hints Strip */}
            {!result && hintLevel > 0 && (
              <div className="mb-2 flex flex-wrap items-center gap-2 rounded-lg border border-sky-500/25 bg-sky-950/40 px-3 py-1.5 text-xs sm:mb-2.5">
                {hintLevel >= 1 && (
                  <span className="text-sky-200">
                    {firstNeighborName
                      ? `Connects to: ${firstNeighborName}`
                      : `Length: ~${activeRoad.lengthMeters}m`}
                  </span>
                )}
                {hintLevel >= 2 && (
                  <span className="rounded bg-slate-900 px-2 py-0.5 font-mono text-xs tracking-wider text-amber-300">
                    {buildInitialsHint(activeRoad.name)}
                  </span>
                )}
              </div>
            )}

            {/* Mode: Type Name */}
            {mode === 'type' && !result && (
              <form
                onSubmit={(e) => {
                  e.preventDefault();
                  onSubmitTyped();
                }}
                className="flex items-center gap-2"
              >
                <input
                  ref={inputRef}
                  type="text"
                  enterKeyHint="go"
                  value={typedInput}
                  onChange={(e) => onChangeTypedInput(e.target.value)}
                  placeholder="Type road name..."
                  autoComplete="off"
                  autoCorrect="off"
                  spellCheck={false}
                  className="min-w-0 flex-1 rounded-xl border border-slate-700 bg-slate-900/90 px-3.5 py-2.5 text-base text-white placeholder:text-slate-500 focus:border-amber-400 focus:outline-none focus:ring-2 focus:ring-amber-400/20 sm:px-4 sm:text-sm"
                />
                <button
                  type="submit"
                  className="shrink-0 rounded-xl bg-amber-500 px-4 py-2.5 text-sm font-semibold text-slate-950 transition hover:bg-amber-400 sm:px-5"
                >
                  Check
                </button>
              </form>
            )}

            {/* Mode: Multiple Choice */}
            {mode === 'choice' && (
              <div className="grid grid-cols-1 gap-1.5 sm:grid-cols-2 sm:gap-2">
                {choiceOptions.map((opt, idx) => {
                  const isTarget = opt.id === activeRoad.id;
                  const isPicked = opt.id === selectedChoiceId;
                  let btnCls =
                    'border-slate-700/80 bg-slate-900/80 text-slate-100 hover:border-amber-400/60 hover:bg-slate-800';
                  if (result) {
                    if (isTarget) {
                      btnCls = 'border-emerald-500 bg-emerald-500/20 text-emerald-100';
                    } else if (isPicked && !isTarget) {
                      btnCls = 'border-rose-500 bg-rose-500/20 text-rose-200';
                    } else {
                      btnCls = 'border-slate-800 bg-slate-900/40 text-slate-500';
                    }
                  }

                  return (
                    <button
                      key={opt.id}
                      disabled={Boolean(result)}
                      onClick={() => onSelectChoice(opt)}
                      className={`flex min-h-[44px] items-center gap-2.5 rounded-xl border px-3 py-2 text-left text-sm font-medium transition sm:px-3.5 sm:py-2.5 ${btnCls}`}
                    >
                      <span className="hidden h-5 w-5 shrink-0 items-center justify-center rounded bg-slate-800 text-[11px] font-bold text-slate-400 sm:flex">
                        {idx + 1}
                      </span>
                      <span className="truncate">{opt.name}</span>
                    </button>
                  );
                })}
              </div>
            )}
          </div>
        )}

        {/* Result Feedback Banner */}
        {result && (
          <div
            className={`mt-2.5 flex flex-col gap-2.5 rounded-xl border px-3.5 py-2.5 sm:mt-3 sm:flex-row sm:items-center sm:justify-between sm:gap-4 sm:px-4 sm:py-3 ${
              result.grade === 'exact'
                ? 'border-emerald-500/40 bg-emerald-500/12'
                : result.grade === 'close' || result.grade === 'partial'
                ? 'border-amber-500/40 bg-amber-500/12'
                : 'border-rose-500/40 bg-rose-500/12'
            }`}
          >
            <div className="min-w-0">
              <div className="flex items-center gap-2">
                <span
                  className={`shrink-0 rounded-md px-2 py-0.5 text-xs font-bold ${
                    result.grade === 'exact'
                      ? 'bg-emerald-500/25 text-emerald-200'
                      : result.grade === 'close' || result.grade === 'partial'
                      ? 'bg-amber-500/25 text-amber-200'
                      : 'bg-rose-500/25 text-rose-200'
                  }`}
                >
                  {result.score}%
                </span>
                <span className="truncate text-sm font-semibold text-white">
                  {result.feedback}
                </span>
              </div>
              <div className="mt-1 flex flex-wrap items-center gap-x-2 gap-y-0.5 text-xs text-slate-300">
                <span className="font-medium text-slate-100">{activeRoad.name}</span>
                {updatedCard && (
                  <span className="text-slate-400">
                    • Review {formatNextReview(updatedCard.due)}
                  </span>
                )}
                {activeRoad.neighbors.length > 0 && (
                  <span className="truncate text-sky-300/90">
                    • Meets{' '}
                    {activeRoad.neighbors
                      .slice(0, 2)
                      .map((id) => allRoadsById.get(id)?.name)
                      .filter(Boolean)
                      .join(', ')}
                  </span>
                )}
              </div>
            </div>

            <button
              onClick={onNext}
              className="inline-flex w-full shrink-0 items-center justify-center gap-1.5 rounded-xl bg-slate-100 px-4 py-2.5 text-xs font-bold text-slate-950 transition hover:bg-white sm:w-auto sm:py-2"
            >
              Next
              <ArrowRight className="h-3.5 w-3.5" />
            </button>
          </div>
        )}
      </div>
    </div>
  );
}
