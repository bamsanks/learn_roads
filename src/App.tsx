import { useCallback, useEffect, useMemo, useState } from 'react';
import type {
  AppView,
  Area,
  BristolDataset,
  MatchResult,
  QuizSettings,
  Road,
  RoadTier,
  StoredCard,
} from './types';
import {
  clearAllCards,
  DEFAULT_SETTINGS,
  exportProgressJson,
  importProgressJson,
  loadAllCards,
  loadSettings,
  saveCard,
  saveSettings,
} from './store/db';
import { buildSessionQueue, reviewRoadCard } from './engine/fsrs';
import {
  distancePointToRoadMeters,
  evaluateLocateAnswer,
  evaluateTypedAnswer,
} from './engine/matcher';
import { buildMultipleChoiceOptions } from './engine/distractors';
import { MapCanvas, type LocateFeedback } from './components/MapCanvas';
import { Sidebar } from './components/Sidebar';
import { QuizHUD } from './components/QuizHUD';
import type { ParsedCustomBoundary } from './utils/geometry';

function computeCombinedBbox(
  items: Array<{ bbox: [number, number, number, number] }>
): [number, number, number, number] | null {
  if (items.length === 0) return null;
  let minLng = Infinity;
  let minLat = Infinity;
  let maxLng = -Infinity;
  let maxLat = -Infinity;
  for (const item of items) {
    if (item.bbox[0] < minLng) minLng = item.bbox[0];
    if (item.bbox[1] < minLat) minLat = item.bbox[1];
    if (item.bbox[2] > maxLng) maxLng = item.bbox[2];
    if (item.bbox[3] > maxLat) maxLat = item.bbox[3];
  }
  return [minLng, minLat, maxLng, maxLat];
}

export default function App() {
  const [dataset, setDataset] = useState<BristolDataset | null>(null);
  const [loadError, setLoadError] = useState<string | null>(null);
  const [cards, setCards] = useState<Record<string, StoredCard>>({});
  const [settings, setSettings] = useState<QuizSettings>(DEFAULT_SETTINGS);
  const [hydrated, setHydrated] = useState(false);

  const [view, setView] = useState<AppView>('quiz');
  const [mapTheme, setMapTheme] = useState<'light' | 'dark'>('light');
  const [exploreColorBy, setExploreColorBy] = useState<'tier' | 'mastery'>('tier');
  const [selectedInspectRoad, setSelectedInspectRoad] = useState<Road | null>(null);
  const [customBoundary, setCustomBoundary] = useState<ParsedCustomBoundary | null>(null);
  const [focusBbox, setFocusBbox] = useState<[number, number, number, number] | null>(null);
  const [recenterSignal, setRecenterSignal] = useState(0);

  // Active quiz session state
  const [queue, setQueue] = useState<Road[]>([]);
  const [currentIndex, setCurrentIndex] = useState(0);
  const [requeuedIds, setRequeuedIds] = useState<Set<string>>(() => new Set());
  const [typedInput, setTypedInput] = useState('');
  const [choiceOptions, setChoiceOptions] = useState<Road[]>([]);
  const [selectedChoiceId, setSelectedChoiceId] = useState<string | null>(null);
  const [hintLevel, setHintLevel] = useState<0 | 1 | 2>(0);
  const [result, setResult] = useState<MatchResult | null>(null);
  const [updatedCard, setUpdatedCard] = useState<StoredCard | null>(null);
  const [locateFeedback, setLocateFeedback] = useState<LocateFeedback | null>(null);
  const [sessionFinished, setSessionFinished] = useState(false);
  const [sessionStats, setSessionStats] = useState({
    answered: 0,
    totalScore: 0,
    exact: 0,
    close: 0,
    missed: 0,
    streak: 0,
  });

  // Boot: load dataset + IndexedDB state
  useEffect(() => {
    let cancelled = false;
    Promise.all([
      fetch(`${import.meta.env.BASE_URL}data/bristol-roads.json`).then((r) => {
        if (!r.ok) throw new Error(`Failed to load dataset (HTTP ${r.status})`);
        return r.json() as Promise<BristolDataset>;
      }),
      loadAllCards(),
      loadSettings(),
    ])
      .then(([data, storedCards, storedSettings]) => {
        if (cancelled) return;
        setDataset(data);
        setCards(storedCards);
        setSettings(storedSettings);
        setHydrated(true);
      })
      .catch((err) => {
        if (cancelled) return;
        setLoadError(err instanceof Error ? err.message : 'Failed to load data');
      });

    return () => {
      cancelled = true;
    };
  }, []);

  const allRoadsById = useMemo(() => {
    const map = new Map<string, Road>();
    if (dataset) {
      for (const r of dataset.roads) map.set(r.id, r);
    }
    return map;
  }, [dataset]);

  const areasById = useMemo(() => {
    const map = new Map<string, Area>();
    if (dataset) {
      for (const a of dataset.areas) map.set(a.id, a);
    }
    return map;
  }, [dataset]);

  const filteredRoads = useMemo(() => {
    if (!dataset) return [];
    const tierSet = new Set(settings.selectedTiers);
    const areaSet = new Set(settings.selectedAreas);
    const filterByArea = areaSet.size > 0;

    return dataset.roads.filter((r) => {
      if (!tierSet.has(r.tier)) return false;
      if (filterByArea && !r.areas.some((a) => areaSet.has(a))) return false;
      return true;
    });
  }, [dataset, settings.selectedAreas, settings.selectedTiers]);

  const visibleRoads = useMemo(() => {
    if (!dataset) return [];
    if (view === 'inspector') return dataset.roads;
    return filteredRoads;
  }, [dataset, view, filteredRoads]);

  const activeRoad = queue[currentIndex] ?? null;

  const resetCardInteraction = useCallback(
    (nextRoad: Road | null, mode: QuizSettings['mode'], allRoads: Road[]) => {
      setTypedInput('');
      setSelectedChoiceId(null);
      setHintLevel(0);
      setResult(null);
      setUpdatedCard(null);
      setLocateFeedback(null);
      if (nextRoad && mode === 'choice') {
        setChoiceOptions(buildMultipleChoiceOptions(nextRoad, allRoads, 4));
      } else {
        setChoiceOptions([]);
      }
    },
    []
  );

  const startNewSession = useCallback(
    (
      pool: Road[] = filteredRoads,
      currentCards: Record<string, StoredCard> = cards,
      curSettings: QuizSettings = settings
    ) => {
      if (!dataset) return;
      const nextQueue = buildSessionQueue(
        pool,
        currentCards,
        curSettings.sessionSize,
        curSettings.newPerSession
      );
      setQueue(nextQueue);
      setCurrentIndex(0);
      setRequeuedIds(new Set());
      setSessionFinished(false);
      setSessionStats({
        answered: 0,
        totalScore: 0,
        exact: 0,
        close: 0,
        missed: 0,
        streak: 0,
      });
      resetCardInteraction(nextQueue[0] ?? null, curSettings.mode, dataset.roads);

      // Frame selected areas cleanly (especially helpful for Locate mode)
      const selectedAreaObjs =
        curSettings.selectedAreas.length > 0
          ? dataset.areas.filter((a) => curSettings.selectedAreas.includes(a.id))
          : dataset.areas;
      setFocusBbox(computeCombinedBbox(selectedAreaObjs));
    },
    [dataset, filteredRoads, cards, settings, resetCardInteraction]
  );

  // Auto-start a session once hydrated or when pool filters/mode change
  const filterSignature = `${settings.selectedAreas.join(',')}|${settings.selectedTiers.join(',')}|${settings.mode}`;
  useEffect(() => {
    if (!hydrated || !dataset) return;
    startNewSession(filteredRoads, cards, settings);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [hydrated, filterSignature]);

  const updateSettings = useCallback((patch: Partial<QuizSettings>) => {
    setSettings((prev) => {
      const next = { ...prev, ...patch };
      saveSettings(next).catch(console.error);
      return next;
    });
  }, []);

  const recordOutcome = useCallback(
    (road: Road, outcome: MatchResult, usedHints: number) => {
      setResult(outcome);
      const nextCard = reviewRoadCard(
        road.id,
        cards[road.id],
        outcome.grade,
        outcome.score,
        usedHints
      );
      setUpdatedCard(nextCard);
      setCards((prev) => ({ ...prev, [road.id]: nextCard }));
      saveCard(nextCard).catch(console.error);

      setSessionStats((prev) => ({
        answered: prev.answered + 1,
        totalScore: prev.totalScore + outcome.score,
        exact: prev.exact + (outcome.grade === 'exact' ? 1 : 0),
        close: prev.close + (outcome.grade === 'close' || outcome.grade === 'partial' ? 1 : 0),
        missed: prev.missed + (outcome.grade === 'miss' ? 1 : 0),
        streak: outcome.accepted ? prev.streak + 1 : 0,
      }));

      // Re-queue missed roads once within the same session for immediate reinforcement
      if (outcome.grade === 'miss' && !requeuedIds.has(road.id)) {
        setRequeuedIds((prev) => new Set(prev).add(road.id));
        setQueue((prev) => {
          const insertAt = Math.min(prev.length, currentIndex + 3);
          const copy = [...prev];
          copy.splice(insertAt, 0, road);
          return copy;
        });
      }
    },
    [cards, currentIndex, requeuedIds]
  );

  const handleSubmitTyped = useCallback(() => {
    if (!activeRoad || result) return;
    const evaluation = evaluateTypedAnswer(typedInput, activeRoad.name, settings.strictSuffix);
    recordOutcome(activeRoad, evaluation, hintLevel);
  }, [activeRoad, result, typedInput, settings.strictSuffix, hintLevel, recordOutcome]);

  const handleSelectChoice = useCallback(
    (picked: Road) => {
      if (!activeRoad || result) return;
      setSelectedChoiceId(picked.id);
      const isRight = picked.id === activeRoad.id;
      const outcome: MatchResult = isRight
        ? { grade: 'exact', score: 100, feedback: 'Spot on!', accepted: true }
        : {
            grade: 'miss',
            score: 0,
            feedback: `That's ${activeRoad.name} (you picked ${picked.name})`,
            accepted: false,
          };
      recordOutcome(activeRoad, outcome, hintLevel);
    },
    [activeRoad, result, hintLevel, recordOutcome]
  );

  const handleMapClickLocate = useCallback(
    (lngLat: [number, number]) => {
      if (!activeRoad || result || settings.mode !== 'locate') return;
      const { distanceMeters, nearestPoint } = distancePointToRoadMeters(lngLat, activeRoad.coords);
      setLocateFeedback({
        clickedPoint: lngLat,
        nearestPoint,
        distanceMeters,
      });
      const evaluation = evaluateLocateAnswer(distanceMeters);
      recordOutcome(activeRoad, evaluation, hintLevel);
    },
    [activeRoad, result, settings.mode, hintLevel, recordOutcome]
  );

  const handleGiveUp = useCallback(() => {
    if (!activeRoad || result) return;
    recordOutcome(
      activeRoad,
      {
        grade: 'miss',
        score: 0,
        feedback: `Revealed: ${activeRoad.name}`,
        accepted: false,
      },
      2
    );
  }, [activeRoad, result, recordOutcome]);

  const handleNext = useCallback(() => {
    if (!dataset) return;
    const nextIdx = currentIndex + 1;
    if (nextIdx >= queue.length) {
      setSessionFinished(true);
      setResult(null);
      setLocateFeedback(null);
      return;
    }
    setCurrentIndex(nextIdx);
    resetCardInteraction(queue[nextIdx], settings.mode, dataset.roads);
  }, [dataset, currentIndex, queue, settings.mode, resetCardInteraction]);

  const handleQuizSingleRoad = useCallback(
    (road: Road) => {
      if (!dataset) return;
      setView('quiz');
      setQueue([road]);
      setCurrentIndex(0);
      setSessionFinished(false);
      setSessionStats({ answered: 0, totalScore: 0, exact: 0, close: 0, missed: 0, streak: 0 });
      resetCardInteraction(road, settings.mode, dataset.roads);
    },
    [dataset, settings.mode, resetCardInteraction]
  );

  const handleFocusArea = useCallback((area: Area) => {
    setFocusBbox(area.bbox);
    setRecenterSignal((n) => n + 1);
  }, []);

  const handleExportProgress = useCallback(async () => {
    const json = await exportProgressJson();
    const blob = new Blob([json], { type: 'application/json' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = `bristol-road-knowledge-backup-${new Date().toISOString().slice(0, 10)}.json`;
    a.click();
    URL.revokeObjectURL(url);
  }, []);

  const handleImportProgress = useCallback((file: File) => {
    const reader = new FileReader();
    reader.onload = async () => {
      try {
        const imported = await importProgressJson(String(reader.result ?? ''));
        setCards(imported);
      } catch (err) {
        alert(err instanceof Error ? err.message : 'Failed to import backup');
      }
    };
    reader.readAsText(file);
  }, []);

  const handleResetProgress = useCallback(async () => {
    await clearAllCards();
    setCards({});
    startNewSession(filteredRoads, {}, settings);
  }, [filteredRoads, settings, startNewSession]);

  const nextAvailableTier = useMemo<RoadTier | null>(() => {
    const maxTier = Math.max(...settings.selectedTiers) as RoadTier;
    if (maxTier < 4) return (maxTier + 1) as RoadTier;
    return null;
  }, [settings.selectedTiers]);

  if (loadError) {
    return (
      <div className="flex h-screen w-screen items-center justify-center bg-slate-950 p-6 text-slate-200">
        <div className="max-w-md rounded-2xl border border-rose-500/40 bg-slate-900 p-6 text-center">
          <h1 className="text-lg font-bold text-rose-300">Dataset Not Found</h1>
          <p className="mt-2 text-sm text-slate-400">{loadError}</p>
          <p className="mt-3 font-mono text-xs text-slate-500">
            Run `npm run data:all` to fetch & compile Bristol OSM roads.
          </p>
        </div>
      </div>
    );
  }

  if (!dataset || !hydrated) {
    return (
      <div className="flex h-screen w-screen items-center justify-center bg-slate-950 text-slate-300">
        <div className="flex items-center gap-3 text-sm font-medium">
          <span className="h-4 w-4 animate-spin rounded-full border-2 border-amber-400 border-t-transparent" />
          Loading Bristol Road Network...
        </div>
      </div>
    );
  }

  return (
    <div className="relative flex h-screen w-screen overflow-hidden bg-slate-950">
      {/* Left Desktop Control Sidebar */}
      <Sidebar
        view={view}
        onChangeView={(v) => {
          setView(v);
          if (v === 'inspector') {
            setFocusBbox(computeCombinedBbox(dataset.areas));
            setRecenterSignal((n) => n + 1);
          }
        }}
        boundary={dataset.boundary}
        areas={dataset.areas}
        roads={dataset.roads}
        filteredRoads={filteredRoads}
        allRoadsById={allRoadsById}
        cards={cards}
        settings={settings}
        onUpdateSettings={updateSettings}
        onStartSession={() => startNewSession()}
        mapTheme={mapTheme}
        onToggleMapTheme={() => setMapTheme((t) => (t === 'light' ? 'dark' : 'light'))}
        exploreColorBy={exploreColorBy}
        onChangeExploreColorBy={setExploreColorBy}
        selectedInspectRoad={selectedInspectRoad}
        onSelectInspectRoad={(road) => {
          setSelectedInspectRoad(road);
          if (road) {
            setFocusBbox(road.bbox);
            setRecenterSignal((n) => n + 1);
          }
        }}
        onQuizSingleRoad={handleQuizSingleRoad}
        customBoundary={customBoundary}
        onSetCustomBoundary={setCustomBoundary}
        onFocusArea={handleFocusArea}
        onExportProgress={handleExportProgress}
        onImportProgress={handleImportProgress}
        onResetProgress={handleResetProgress}
      />

      {/* Main Map Viewport */}
      <main className="relative flex-1 overflow-hidden">
        <MapCanvas
          boundary={dataset.boundary}
          areas={dataset.areas}
          visibleRoads={visibleRoads}
          allRoadsById={allRoadsById}
          cards={cards}
          view={view}
          selectedAreaIds={settings.selectedAreas}
          activeRoad={sessionFinished ? null : activeRoad}
          hideTargetHighlight={settings.mode === 'locate' && !result}
          revealState={{
            revealed: Boolean(result),
            grade: result?.grade,
            showHintNeighbor: hintLevel >= 1,
          }}
          locateFeedback={locateFeedback}
          onMapClickLocate={handleMapClickLocate}
          onSelectRoad={setSelectedInspectRoad}
          selectedInspectRoad={selectedInspectRoad}
          showAreaLabels={settings.showAreaLabels}
          showMasteryOverlay={settings.showMasteryOverlay}
          mapTheme={mapTheme}
          exploreColorBy={exploreColorBy}
          customBoundary={customBoundary}
          focusBbox={focusBbox}
          recenterSignal={recenterSignal}
        />

        {/* Top-Right Compact Legend */}
        {(view === 'explore' || view === 'inspector' || settings.showMasteryOverlay) && (
          <div className="pointer-events-none absolute right-4 top-4 z-10 rounded-xl border border-slate-800/80 bg-slate-950/88 px-3.5 py-2.5 text-[11px] text-slate-200 shadow-lg backdrop-blur-md">
            {(view === 'explore' && exploreColorBy === 'mastery') ||
            (view === 'quiz' && settings.showMasteryOverlay) ? (
              <div className="flex items-center gap-3">
                <span className="flex items-center gap-1.5">
                  <span className="h-2 w-2 rounded-full bg-emerald-400" /> Mastered
                </span>
                <span className="flex items-center gap-1.5">
                  <span className="h-2 w-2 rounded-full bg-sky-400" /> Review
                </span>
                <span className="flex items-center gap-1.5">
                  <span className="h-2 w-2 rounded-full bg-amber-400" /> Learning
                </span>
                <span className="flex items-center gap-1.5">
                  <span className="h-2 w-2 rounded-full bg-slate-500" /> Unseen
                </span>
              </div>
            ) : (
              <div className="flex items-center gap-3">
                <span className="flex items-center gap-1.5">
                  <span className="h-2 w-2 rounded-full bg-amber-400" /> T1 Arterial
                </span>
                <span className="flex items-center gap-1.5">
                  <span className="h-2 w-2 rounded-full bg-sky-400" /> T2 Connector
                </span>
                <span className="flex items-center gap-1.5">
                  <span className="h-2 w-2 rounded-full bg-violet-400" /> T3 Residential
                </span>
                <span className="flex items-center gap-1.5">
                  <span className="h-2 w-2 rounded-full bg-slate-400" /> T4 Lane
                </span>
              </div>
            )}
          </div>
        )}

        {/* Bottom Floating Quiz HUD */}
        {view === 'quiz' && (
          <div className="pointer-events-none absolute inset-x-0 bottom-5 z-10 px-6">
            <QuizHUD
              mode={settings.mode}
              queue={queue}
              currentIndex={currentIndex}
              activeRoad={activeRoad}
              allRoadsById={allRoadsById}
              areasById={areasById}
              typedInput={typedInput}
              onChangeTypedInput={setTypedInput}
              onSubmitTyped={handleSubmitTyped}
              choiceOptions={choiceOptions}
              selectedChoiceId={selectedChoiceId}
              onSelectChoice={handleSelectChoice}
              hintLevel={hintLevel}
              onRequestHint={() => setHintLevel((h) => (h < 2 ? ((h + 1) as 0 | 1 | 2) : h))}
              onGiveUp={handleGiveUp}
              result={result}
              updatedCard={updatedCard}
              onNext={handleNext}
              onRecenter={() => setRecenterSignal((n) => n + 1)}
              sessionStats={sessionStats}
              sessionFinished={sessionFinished}
              onStartNewSession={() => startNewSession()}
              canExpandTier={nextAvailableTier !== null}
              onQuickExpandTier={
                nextAvailableTier
                  ? () =>
                      updateSettings({
                        selectedTiers: [...settings.selectedTiers, nextAvailableTier],
                      })
                  : undefined
              }
            />
          </div>
        )}
      </main>
    </div>
  );
}
