import { useMemo, useState } from 'react';
import {
  BookOpen,
  Compass,
  Download,
  GraduationCap,
  Layers,
  Map as MapIcon,
  Moon,
  Play,
  RotateCcw,
  Search,
  Sun,
  Upload,
  X,
} from 'lucide-react';
import type {
  AppView,
  Area,
  BoundaryGeoJSON,
  QuizMode,
  QuizSettings,
  RegionName,
  Road,
  RoadTier,
  StoredCard,
} from '../types';
import { formatNextReview, getMasteryStatus, isCardDue } from '../engine/fsrs';
import { BoundaryInspector } from './BoundaryInspector';
import type { ParsedCustomBoundary } from '../utils/geometry';

interface SidebarProps {
  view: AppView;
  onChangeView: (v: AppView) => void;
  boundary: BoundaryGeoJSON;
  areas: Area[];
  roads: Road[];
  filteredRoads: Road[];
  allRoadsById: Map<string, Road>;
  cards: Record<string, StoredCard>;
  settings: QuizSettings;
  onUpdateSettings: (patch: Partial<QuizSettings>) => void;
  onStartSession: () => void;
  mapTheme: 'light' | 'dark';
  onToggleMapTheme: () => void;
  exploreColorBy: 'tier' | 'mastery';
  onChangeExploreColorBy: (mode: 'tier' | 'mastery') => void;
  selectedInspectRoad: Road | null;
  onSelectInspectRoad: (road: Road | null) => void;
  onQuizSingleRoad: (road: Road) => void;
  customBoundary: ParsedCustomBoundary | null;
  onSetCustomBoundary: (parsed: ParsedCustomBoundary | null) => void;
  onFocusArea: (area: Area) => void;
  onExportProgress: () => void;
  onImportProgress: (file: File) => void;
  onResetProgress: () => void;
  mobileOpen?: boolean;
  onCloseMobile?: () => void;
}

const REGIONS: RegionName[] = ['West', 'Central', 'North', 'East', 'South'];

const TIERS: Array<{ tier: RoadTier; name: string; desc: string; dot: string }> = [
  { tier: 1, name: 'T1 Arterials', desc: 'Main A/B roads & bridges', dot: 'bg-amber-400' },
  { tier: 2, name: 'T2 Connectors', desc: 'High streets & footbridges', dot: 'bg-sky-400' },
  { tier: 3, name: 'T3 Residential', desc: 'Local streets', dot: 'bg-violet-400' },
  { tier: 4, name: 'T4 Lanes', desc: 'Closes, mews & alleys', dot: 'bg-slate-400' },
];

const QUIZ_MODES: Array<{ id: QuizMode; label: string; sub: string }> = [
  { id: 'type', label: 'Type Name', sub: 'Active recall' },
  { id: 'choice', label: '4-Choice', sub: 'Recognition' },
  { id: 'locate', label: 'Find on Map', sub: 'Spatial' },
];

export function Sidebar({
  view,
  onChangeView,
  boundary,
  areas,
  roads,
  filteredRoads,
  allRoadsById,
  cards,
  settings,
  onUpdateSettings,
  onStartSession,
  mapTheme,
  onToggleMapTheme,
  exploreColorBy,
  onChangeExploreColorBy,
  selectedInspectRoad,
  onSelectInspectRoad,
  onQuizSingleRoad,
  customBoundary,
  onSetCustomBoundary,
  onFocusArea,
  onExportProgress,
  onImportProgress,
  onResetProgress,
  mobileOpen = false,
  onCloseMobile,
}: SidebarProps) {
  const [searchText, setSearchText] = useState('');
  const [confirmReset, setConfirmReset] = useState(false);

  // Compute global & filtered SRS stats
  const poolStats = useMemo(() => {
    const now = new Date();
    let due = 0;
    let unseen = 0;
    let mastered = 0;
    let learning = 0;
    for (const r of filteredRoads) {
      const c = cards[r.id];
      const status = getMasteryStatus(c);
      if (status === 'unseen') unseen++;
      else if (status === 'mastered') mastered++;
      else learning++;
      if (c && c.totalAttempts > 0 && isCardDue(c, now)) due++;
    }
    return { total: filteredRoads.length, due, unseen, mastered, learning };
  }, [filteredRoads, cards]);

  // Per-area mastery stats for the currently selected tiers
  const areaMasteryMap = useMemo(() => {
    const map = new Map<string, { total: number; known: number }>();
    const tierSet = new Set(settings.selectedTiers);
    for (const a of areas) map.set(a.id, { total: 0, known: 0 });

    for (const r of roads) {
      if (!tierSet.has(r.tier)) continue;
      const status = getMasteryStatus(cards[r.id]);
      const isKnown = status === 'mastered' || status === 'review';
      for (const areaId of r.areas) {
        const entry = map.get(areaId);
        if (entry) {
          entry.total++;
          if (isKnown) entry.known++;
        }
      }
    }
    return map;
  }, [areas, roads, cards, settings.selectedTiers]);

  const exploreSearchResults = useMemo(() => {
    const q = searchText.trim().toLowerCase();
    if (!q) return filteredRoads.slice(0, 40);
    return filteredRoads.filter((r) => r.name.toLowerCase().includes(q)).slice(0, 50);
  }, [filteredRoads, searchText]);

  const toggleArea = (areaId: string) => {
    const cur = settings.selectedAreas;
    if (cur.includes(areaId)) {
      onUpdateSettings({ selectedAreas: cur.filter((id) => id !== areaId) });
    } else {
      onUpdateSettings({ selectedAreas: [...cur, areaId] });
    }
  };

  const toggleTier = (tier: RoadTier) => {
    const cur = settings.selectedTiers;
    if (cur.includes(tier)) {
      if (cur.length === 1) return; // keep at least 1 tier active
      onUpdateSettings({ selectedTiers: cur.filter((t) => t !== tier) });
    } else {
      onUpdateSettings({ selectedTiers: [...cur, tier].sort() as RoadTier[] });
    }
  };

  const areasByRegion = useMemo(() => {
    const grouped: Record<RegionName, Area[]> = {
      West: [],
      Central: [],
      North: [],
      East: [],
      South: [],
    };
    for (const a of areas) grouped[a.region].push(a);
    return grouped;
  }, [areas]);

  return (
    <>
      {/* Mobile Drawer Backdrop */}
      {mobileOpen && (
        <div
          onClick={onCloseMobile}
          className="fixed inset-0 z-30 bg-slate-950/65 backdrop-blur-xs md:hidden"
        />
      )}

      <aside
        className={`fixed inset-y-0 left-0 z-40 flex h-full w-[min(88vw,348px)] shrink-0 flex-col border-r border-slate-800/90 bg-slate-950/96 pt-[env(safe-area-inset-top)] pb-[env(safe-area-inset-bottom)] backdrop-blur-xl transition-transform duration-200 ease-out md:static md:z-20 md:w-[348px] md:translate-x-0 md:pt-0 md:pb-0 ${
          mobileOpen ? 'translate-x-0 shadow-2xl' : '-translate-x-full'
        }`}
      >
        {/* Header */}
        <div className="border-b border-slate-800/80 px-4 py-3.5">
          <div className="flex items-center justify-between">
            <div className="flex items-center gap-2.5">
              <div className="flex h-8 w-8 items-center justify-center rounded-lg bg-amber-500/15 text-amber-400">
                <Compass className="h-5 w-5" />
              </div>
              <div>
                <h1 className="text-sm font-bold tracking-tight text-white">
                  Bristol Road Knowledge
                </h1>
                <p className="text-[11px] text-slate-400">{roads.length} streets mapped</p>
              </div>
            </div>

            <div className="flex items-center gap-1.5">
              <button
                onClick={onToggleMapTheme}
                className="rounded-lg border border-slate-800 bg-slate-900 p-2 text-slate-300 transition hover:bg-slate-800 hover:text-white"
                title={`Switch to ${mapTheme === 'light' ? 'dark' : 'light'} basemap`}
              >
                {mapTheme === 'light' ? <Moon className="h-4 w-4" /> : <Sun className="h-4 w-4" />}
              </button>
              {onCloseMobile && (
                <button
                  onClick={onCloseMobile}
                  className="rounded-lg border border-slate-800 bg-slate-900 p-2 text-slate-300 transition hover:bg-slate-800 hover:text-white md:hidden"
                  title="Close menu"
                  aria-label="Close menu"
                >
                  <X className="h-4 w-4" />
                </button>
              )}
            </div>
          </div>

        {/* Navigation Tabs */}
        <div className="mt-3 grid grid-cols-3 gap-1 rounded-xl bg-slate-900 p-1">
          <button
            onClick={() => onChangeView('quiz')}
            className={`inline-flex items-center justify-center gap-1.5 rounded-lg py-1.5 text-xs font-semibold transition ${
              view === 'quiz'
                ? 'bg-amber-500 text-slate-950 shadow'
                : 'text-slate-400 hover:text-slate-200'
            }`}
          >
            <GraduationCap className="h-3.5 w-3.5" />
            Quiz
          </button>
          <button
            onClick={() => onChangeView('explore')}
            className={`inline-flex items-center justify-center gap-1.5 rounded-lg py-1.5 text-xs font-semibold transition ${
              view === 'explore'
                ? 'bg-sky-500 text-slate-950 shadow'
                : 'text-slate-400 hover:text-slate-200'
            }`}
          >
            <BookOpen className="h-3.5 w-3.5" />
            Explore
          </button>
          <button
            onClick={() => onChangeView('inspector')}
            className={`inline-flex items-center justify-center gap-1.5 rounded-lg py-1.5 text-xs font-semibold transition ${
              view === 'inspector'
                ? 'bg-cyan-500 text-slate-950 shadow'
                : 'text-slate-400 hover:text-slate-200'
            }`}
          >
            <MapIcon className="h-3.5 w-3.5" />
            Boundary
          </button>
        </div>
      </div>

      {/* Scrollable Body */}
      <div className="flex-1 overflow-y-auto px-4 py-3.5">
        {view === 'inspector' ? (
          <BoundaryInspector
            boundary={boundary}
            areas={areas}
            roads={roads}
            customBoundary={customBoundary}
            onSetCustomBoundary={onSetCustomBoundary}
            onFocusArea={(area) => {
              onFocusArea(area);
              onCloseMobile?.();
            }}
          />
        ) : (
          <div className="space-y-4">
            {/* Pool Mastery Summary Card */}
            <div className="rounded-xl border border-slate-800 bg-slate-900/75 p-3">
              <div className="flex items-center justify-between text-xs">
                <span className="font-semibold text-slate-200">Selected Pool</span>
                <span className="font-mono text-slate-400">{poolStats.total} roads</span>
              </div>
              <div className="mt-2 flex h-2 overflow-hidden rounded-full bg-slate-800">
                {poolStats.total > 0 && (
                  <>
                    <div
                      className="bg-emerald-400 transition-all"
                      style={{ width: `${(poolStats.mastered / poolStats.total) * 100}%` }}
                    />
                    <div
                      className="bg-amber-400 transition-all"
                      style={{ width: `${(poolStats.learning / poolStats.total) * 100}%` }}
                    />
                  </>
                )}
              </div>
              <div className="mt-2 flex items-center justify-between text-[11px] text-slate-400">
                <span>
                  <strong className="text-emerald-400">{poolStats.mastered}</strong> mastered
                </span>
                <span>
                  <strong className="text-amber-300">{poolStats.due}</strong> due
                </span>
                <span>
                  <strong className="text-slate-200">{poolStats.unseen}</strong> unseen
                </span>
              </div>

              {view === 'quiz' && (
                <button
                  onClick={() => {
                    onStartSession();
                    onCloseMobile?.();
                  }}
                  disabled={poolStats.total === 0}
                  className="mt-3 inline-flex w-full items-center justify-center gap-2 rounded-lg bg-amber-500 px-3 py-2.5 text-xs font-bold text-slate-950 transition hover:bg-amber-400 disabled:opacity-40"
                >
                  <Play className="h-3.5 w-3.5 fill-current" />
                  New Session ({Math.min(settings.sessionSize, poolStats.total)} roads)
                </button>
              )}
            </div>

            {/* Quiz Mode Picker (Quiz tab only) */}
            {view === 'quiz' && (
              <div>
                <h3 className="mb-1.5 text-[11px] font-semibold uppercase tracking-wider text-slate-400">
                  Quiz Mode
                </h3>
                <div className="grid grid-cols-3 gap-1.5">
                  {QUIZ_MODES.map((m) => (
                    <button
                      key={m.id}
                      onClick={() => onUpdateSettings({ mode: m.id })}
                      className={`rounded-lg border px-2 py-2 text-center transition ${
                        settings.mode === m.id
                          ? 'border-amber-400/70 bg-amber-500/15 text-amber-200'
                          : 'border-slate-800 bg-slate-900/60 text-slate-300 hover:border-slate-700'
                      }`}
                    >
                      <div className="text-xs font-semibold">{m.label}</div>
                      <div className="text-[10px] text-slate-400">{m.sub}</div>
                    </button>
                  ))}
                </div>
              </div>
            )}

            {/* Explore Color Mode & Selected Road Inspector (Explore tab only) */}
            {view === 'explore' && (
              <div className="space-y-3">
                <div className="flex items-center justify-between">
                  <span className="text-[11px] font-semibold uppercase tracking-wider text-slate-400">
                    Colour Roads By
                  </span>
                  <div className="inline-flex rounded-lg bg-slate-900 p-0.5 text-[11px]">
                    <button
                      onClick={() => onChangeExploreColorBy('tier')}
                      className={`rounded-md px-2.5 py-1 font-medium ${
                        exploreColorBy === 'tier'
                          ? 'bg-slate-700 text-white'
                          : 'text-slate-400 hover:text-slate-200'
                      }`}
                    >
                      Road Tier
                    </button>
                    <button
                      onClick={() => onChangeExploreColorBy('mastery')}
                      className={`rounded-md px-2.5 py-1 font-medium ${
                        exploreColorBy === 'mastery'
                          ? 'bg-emerald-600 text-white'
                          : 'text-slate-400 hover:text-slate-200'
                      }`}
                    >
                      Mastery
                    </button>
                  </div>
                </div>

                {selectedInspectRoad && (
                  <div className="rounded-xl border border-sky-500/35 bg-sky-950/30 p-3">
                    <div className="flex items-start justify-between gap-2">
                      <div>
                        <div className="text-sm font-bold text-white">
                          {selectedInspectRoad.name}
                        </div>
                        <div className="mt-0.5 text-[11px] text-slate-300">
                          Tier {selectedInspectRoad.tier} • {selectedInspectRoad.lengthMeters}m
                          {selectedInspectRoad.ref ? ` • ${selectedInspectRoad.ref}` : ''}
                        </div>
                      </div>
                      <button
                        onClick={() => {
                          onQuizSingleRoad(selectedInspectRoad);
                          onCloseMobile?.();
                        }}
                        className="shrink-0 rounded-md bg-amber-500 px-2.5 py-1 text-[11px] font-bold text-slate-950 hover:bg-amber-400"
                      >
                        Practice
                      </button>
                    </div>

                    {cards[selectedInspectRoad.id] && (
                      <div className="mt-2 text-[11px] text-slate-300">
                        Status:{' '}
                        <span className="font-semibold capitalize text-emerald-300">
                          {getMasteryStatus(cards[selectedInspectRoad.id])}
                        </span>{' '}
                        • Best: {cards[selectedInspectRoad.id].bestScore}% • Review{' '}
                        {formatNextReview(cards[selectedInspectRoad.id].due)}
                      </div>
                    )}

                    {selectedInspectRoad.neighbors.length > 0 && (
                      <div className="mt-2 border-t border-slate-800/80 pt-2">
                        <div className="mb-1 text-[10px] font-semibold uppercase tracking-wider text-slate-400">
                          Intersecting Roads
                        </div>
                        <div className="flex flex-wrap gap-1">
                          {selectedInspectRoad.neighbors.slice(0, 6).map((nid) => {
                            const nr = allRoadsById.get(nid);
                            if (!nr) return null;
                            return (
                              <button
                                key={nid}
                                onClick={() => onSelectInspectRoad(nr)}
                                className="rounded bg-slate-900/90 px-2 py-0.5 text-[11px] text-sky-200 hover:bg-slate-800"
                              >
                                {nr.name}
                              </button>
                            );
                          })}
                        </div>
                      </div>
                    )}
                  </div>
                )}
              </div>
            )}

            {/* Road Difficulty Tiers */}
            <div>
              <div className="mb-1.5 flex items-center justify-between">
                <h3 className="text-[11px] font-semibold uppercase tracking-wider text-slate-400">
                  Road Difficulty Tiers
                </h3>
                <Layers className="h-3.5 w-3.5 text-slate-500" />
              </div>
              <div className="grid grid-cols-2 gap-1.5">
                {TIERS.map((t) => {
                  const active = settings.selectedTiers.includes(t.tier);
                  return (
                    <button
                      key={t.tier}
                      onClick={() => toggleTier(t.tier)}
                      className={`rounded-lg border px-2.5 py-1.5 text-left transition ${
                        active
                          ? 'border-slate-600 bg-slate-800/90 text-white'
                          : 'border-slate-800/80 bg-slate-900/40 text-slate-500 hover:text-slate-300'
                      }`}
                    >
                      <div className="flex items-center gap-1.5 text-xs font-semibold">
                        <span className={`h-2 w-2 rounded-full ${t.dot}`} />
                        {t.name}
                      </div>
                      <div className="mt-0.5 truncate text-[10px] text-slate-400">{t.desc}</div>
                    </button>
                  );
                })}
              </div>
            </div>

            {/* Neighbourhood Selector */}
            <div>
              <div className="mb-1.5 flex items-center justify-between">
                <h3 className="text-[11px] font-semibold uppercase tracking-wider text-slate-400">
                  Bristol Areas
                </h3>
                <div className="flex items-center gap-2 text-[11px]">
                  <button
                    onClick={() => onUpdateSettings({ selectedAreas: [] })}
                    className={`font-medium ${
                      settings.selectedAreas.length === 0
                        ? 'text-amber-300'
                        : 'text-slate-400 hover:text-slate-200'
                    }`}
                  >
                    All Bristol
                  </button>
                  {settings.selectedAreas.length > 0 && (
                    <button
                      onClick={() => onUpdateSettings({ selectedAreas: ['clifton'] })}
                      className="text-slate-400 hover:text-slate-200"
                    >
                      Reset
                    </button>
                  )}
                </div>
              </div>

              <div className="space-y-2.5">
                {REGIONS.map((region) => (
                  <div key={region}>
                    <div className="mb-1 text-[10px] font-semibold uppercase tracking-wider text-slate-500">
                      {region}
                    </div>
                    <div className="space-y-1">
                      {areasByRegion[region].map((area) => {
                        const isSelected =
                          settings.selectedAreas.length === 0 ||
                          settings.selectedAreas.includes(area.id);
                        const explicitlySelected = settings.selectedAreas.includes(area.id);
                        const stats = areaMasteryMap.get(area.id) ?? { total: 0, known: 0 };
                        const pct = stats.total > 0 ? Math.round((stats.known / stats.total) * 100) : 0;

                        return (
                          <button
                            key={area.id}
                            onClick={() => toggleArea(area.id)}
                            className={`group flex w-full items-center justify-between rounded-lg border px-2.5 py-1.5 text-left text-xs transition ${
                              explicitlySelected
                                ? 'border-amber-500/50 bg-amber-500/10 text-white'
                                : isSelected
                                ? 'border-slate-800 bg-slate-900/60 text-slate-200 hover:border-slate-700'
                                : 'border-slate-900 bg-slate-950/60 text-slate-500 hover:border-slate-800 hover:text-slate-300'
                            }`}
                          >
                            <div className="min-w-0 flex-1 pr-2">
                              <div className="flex items-center gap-1.5">
                                <span
                                  className="h-2 w-2 shrink-0 rounded-full"
                                  style={{ backgroundColor: area.color }}
                                />
                                <span className="truncate font-medium">{area.name}</span>
                              </div>
                            </div>
                            <div className="flex shrink-0 items-center gap-2">
                              <div className="h-1.5 w-12 overflow-hidden rounded-full bg-slate-800">
                                <div
                                  className="h-full bg-emerald-400"
                                  style={{ width: `${pct}%` }}
                                />
                              </div>
                              <span className="w-7 text-right font-mono text-[11px] text-slate-400">
                                {stats.total}
                              </span>
                            </div>
                          </button>
                        );
                      })}
                    </div>
                  </div>
                ))}
              </div>
            </div>

            {/* Study Options (Quiz tab) */}
            {view === 'quiz' && (
              <div className="space-y-2 rounded-xl border border-slate-800/80 bg-slate-900/50 p-3 text-xs">
                <div className="text-[11px] font-semibold uppercase tracking-wider text-slate-400">
                  Study Options
                </div>
                <label className="flex cursor-pointer items-center justify-between text-slate-300">
                  <span>Show neighbourhood labels</span>
                  <input
                    type="checkbox"
                    checked={settings.showAreaLabels}
                    onChange={(e) => onUpdateSettings({ showAreaLabels: e.target.checked })}
                    className="h-3.5 w-3.5 accent-amber-500"
                  />
                </label>
                <label className="flex cursor-pointer items-center justify-between text-slate-300">
                  <span>Show mastery overlay on map</span>
                  <input
                    type="checkbox"
                    checked={settings.showMasteryOverlay}
                    onChange={(e) => onUpdateSettings({ showMasteryOverlay: e.target.checked })}
                    className="h-3.5 w-3.5 accent-emerald-500"
                  />
                </label>
                <label className="flex cursor-pointer items-center justify-between text-slate-300">
                  <span>Require strict suffix (Rd/St/Ave)</span>
                  <input
                    type="checkbox"
                    checked={settings.strictSuffix}
                    onChange={(e) => onUpdateSettings({ strictSuffix: e.target.checked })}
                    className="h-3.5 w-3.5 accent-amber-500"
                  />
                </label>
              </div>
            )}

            {/* Explore Search List */}
            {view === 'explore' && (
              <div>
                <div className="relative mb-2">
                  <Search className="pointer-events-none absolute left-2.5 top-2.5 h-3.5 w-3.5 text-slate-500" />
                  <input
                    type="text"
                    value={searchText}
                    onChange={(e) => setSearchText(e.target.value)}
                    placeholder="Search roads in selection..."
                    className="w-full rounded-lg border border-slate-800 bg-slate-900 py-2 pl-8 pr-3 text-xs text-slate-100 placeholder:text-slate-500 focus:border-sky-400 focus:outline-none"
                  />
                </div>
                <div className="max-h-56 space-y-1 overflow-y-auto pr-1">
                  {exploreSearchResults.map((r) => {
                    const status = getMasteryStatus(cards[r.id]);
                    const dotCls =
                      status === 'mastered'
                        ? 'bg-emerald-400'
                        : status === 'review'
                        ? 'bg-sky-400'
                        : status === 'learning'
                        ? 'bg-amber-400'
                        : 'bg-slate-600';
                    return (
                      <button
                        key={r.id}
                        onClick={() => {
                          onSelectInspectRoad(r);
                          onCloseMobile?.();
                        }}
                        className={`flex w-full items-center justify-between rounded-md px-2 py-2 text-left text-xs transition ${
                          selectedInspectRoad?.id === r.id
                            ? 'bg-sky-500/20 text-white'
                            : 'text-slate-300 hover:bg-slate-800/70'
                        }`}
                      >
                        <span className="flex items-center gap-2 truncate">
                          <span className={`h-2 w-2 shrink-0 rounded-full ${dotCls}`} />
                          <span className="truncate">{r.name}</span>
                        </span>
                        <span className="shrink-0 font-mono text-[10px] text-slate-500">
                          T{r.tier}
                        </span>
                      </button>
                    );
                  })}
                </div>
              </div>
            )}
          </div>
        )}
      </div>

      {/* Footer: Backup / Reset */}
      <div className="flex items-center justify-between border-t border-slate-800/80 px-4 py-2.5 text-[11px] text-slate-400">
        <div className="flex items-center gap-2">
          <button
            onClick={onExportProgress}
            className="inline-flex items-center gap-1 rounded px-2 py-1 hover:bg-slate-800 hover:text-slate-200"
            title="Export progress JSON"
          >
            <Download className="h-3 w-3" />
            Backup
          </button>
          <label className="inline-flex cursor-pointer items-center gap-1 rounded px-2 py-1 hover:bg-slate-800 hover:text-slate-200">
            <Upload className="h-3 w-3" />
            Import
            <input
              type="file"
              accept=".json"
              className="hidden"
              onChange={(e) => {
                const file = e.target.files?.[0];
                if (file) onImportProgress(file);
              }}
            />
          </label>
        </div>

        {confirmReset ? (
          <div className="flex items-center gap-1.5">
            <button
              onClick={() => {
                onResetProgress();
                setConfirmReset(false);
              }}
              className="rounded bg-rose-600 px-2 py-0.5 font-semibold text-white hover:bg-rose-500"
            >
              Confirm
            </button>
            <button
              onClick={() => setConfirmReset(false)}
              className="rounded px-1.5 py-0.5 text-slate-400 hover:text-slate-200"
            >
              Cancel
            </button>
          </div>
        ) : (
          <button
            onClick={() => setConfirmReset(true)}
            className="inline-flex items-center gap-1 rounded px-2 py-1 text-slate-500 hover:bg-slate-800 hover:text-rose-300"
            title="Reset all SRS progress"
          >
            <RotateCcw className="h-3 w-3" />
            Reset
          </button>
        )}
      </div>
    </aside>
    </>
  );
}
